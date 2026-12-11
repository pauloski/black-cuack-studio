// Utilidades compartidas por los scripts locales de la Zona de familias.
// NADA de esto se despliega: corre solo en tu máquina (Node 18+).
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp']);
export const VIDEO_EXT = new Set(['.mp4', '.mov', '.m4v']);

// --- Hash del código: HMAC-SHA256(key = COOKIE_SECRET, msg = código normalizado).
// DEBE producir exactamente el mismo hex que functions/_lib/familias.js (Web Crypto).
export function normalizeCode(code) {
  return String(code == null ? '' : code).normalize('NFKC').toLowerCase().replace(/\s+/g, '');
}
export function codeHashHex(secret, code) {
  return crypto.createHmac('sha256', String(secret)).update(normalizeCode(code), 'utf8').digest('hex');
}

// --- Parse de argumentos estilo --clave valor / --flag ---
export function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) { out[key] = true; }
      else { out[key] = next; i++; }
    } else { out._.push(a); }
  }
  return out;
}

// --- Ejecutar comando mostrando salida; lanza si falla (salvo allowFail) ---
export function run(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, { stdio: opts.quiet ? 'pipe' : 'inherit', encoding: 'utf8', env: { ...process.env, ...(opts.env || {}) } });
  if (res.error) { if (opts.allowFail) return res; throw res.error; }
  if (res.status !== 0 && !opts.allowFail) {
    throw new Error(`Comando falló (${res.status}): ${cmd} ${args.join(' ')}\n${res.stderr || ''}`);
  }
  return res;
}
export function capture(cmd, args) {
  const res = spawnSync(cmd, args, { encoding: 'utf8' });
  return (res.stdout || '').trim();
}
export function has(cmd) {
  const res = spawnSync(process.platform === 'win32' ? 'where' : 'which', [cmd], { encoding: 'utf8' });
  return res.status === 0;
}

// --- ffprobe: dimensiones + duración ---
export function probe(file) {
  const out = capture('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height:format=duration', '-of', 'json', file]);
  try {
    const j = JSON.parse(out);
    const s = (j.streams && j.streams[0]) || {};
    return { width: +s.width || 0, height: +s.height || 0, duration: Math.round(+((j.format || {}).duration) || 0) };
  } catch { return { width: 0, height: 0, duration: 0 }; }
}

// --- Formato chileno de peso: 394534629 -> "394,5 MB" ---
export function humanSize(bytes) {
  const b = Number(bytes) || 0;
  if (b >= 1e6) return (b / 1e6).toFixed(1).replace('.', ',') + ' MB';
  if (b >= 1e3) return Math.round(b / 1e3) + ' KB';
  return b + ' B';
}
export function mmss(sec) {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  return m + ':' + String(s % 60).padStart(2, '0');
}

// --- slug seguro para URLs/paths ---
export function slug(str) {
  return String(str).normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'item';
}
// nombre de archivo limpio para descargas (conserva extensión)
export function cleanFileName(name) {
  const ext = path.extname(name);
  const base = path.basename(name, ext);
  return slug(base) + ext.toLowerCase();
}

export function ensureDir(d) { fs.mkdirSync(d, { recursive: true }); return d; }
export function exists(p) { try { fs.accessSync(p); return true; } catch { return false; } }
