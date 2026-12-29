/* ============================================================================
   functions/_lib/familias.js — Lógica compartida de la Zona de familias.

   Seguridad real para material de menores:
   - El código se compara por HMAC-SHA256(COOKIE_SECRET, código) en tiempo
     constante; el código en texto NUNCA vive en el servidor ni en el cliente.
   - La sesión es una cookie firmada (HMAC) por edición: una cookie de 2026 no
     sirve para 2027.
   - Nada bajo /media/<edición>/ se entrega sin una cookie válida de ESA edición.

   Debe mantener PARIDAD con scripts/familias/lib/common.mjs (mismo hash).
   ============================================================================ */

const enc = new TextEncoder();

// Normalización del código: idéntica en Node y aquí.
export function normalizeCode(code) {
  return String(code == null ? '' : code).normalize('NFKC').toLowerCase().replace(/\s+/g, '');
}

function toHex(buf) {
  const b = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < b.length; i++) s += b[i].toString(16).padStart(2, '0');
  return s;
}

async function hmacKey(secret) {
  return crypto.subtle.importKey('raw', enc.encode(String(secret)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
}
export async function hmacHex(secret, message) {
  const key = await hmacKey(secret);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(String(message)));
  return toHex(sig);
}

// Hash del código de acceso (lo que guarda la edición en KV como codeHash).
export async function codeHashHex(secret, code) {
  return hmacHex(secret, normalizeCode(code));
}

// Comparación en tiempo constante de dos strings hex del mismo largo.
export function timingSafeEqualHex(a, b) {
  a = String(a || ''); b = String(b || '');
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// --- base64url sin dependencias ---
function b64urlEncode(str) {
  return btoa(unescape(encodeURIComponent(str))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64urlDecode(str) {
  str = str.replace(/-/g, '+').replace(/_/g, '/');
  while (str.length % 4) str += '=';
  return decodeURIComponent(escape(atob(str)));
}

// Nombre de cookie por edición: bq_fam_<id-normalizado>
export function cookieName(editionId) {
  return 'bq_fam_' + String(editionId).replace(/[^a-z0-9]+/gi, '-').toLowerCase();
}

// Firma una sesión para una edición. payload = { e: id, exp: epochSeg }.
export async function signSession(secret, editionId, expEpochSec) {
  const payload = b64urlEncode(JSON.stringify({ e: editionId, exp: expEpochSec }));
  const sig = await hmacHex(secret, payload);
  return payload + '.' + sig;
}
// Verifica el token para una edición dada. Devuelve true solo si firma y
// expiración son válidas y el token pertenece a ESA edición.
export async function verifySession(secret, token, editionId) {
  if (!token || token.indexOf('.') < 0) return false;
  const [payload, sig] = token.split('.');
  const expected = await hmacHex(secret, payload);
  if (!timingSafeEqualHex(sig, expected)) return false;
  let data;
  try { data = JSON.parse(b64urlDecode(payload)); } catch { return false; }
  if (data.e !== editionId) return false;
  if (!data.exp || data.exp < Math.floor(Date.now() / 1000)) return false;
  return true;
}

// --- Cookies ---
export function parseCookies(request) {
  const out = {};
  const h = request.headers.get('Cookie') || '';
  for (const part of h.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

// --- Ediciones (KV EDITIONS) ---
export async function getEdition(env, id) {
  if (!id) return null;
  return env.EDITIONS.get(id, 'json');
}
export async function listActiveEditions(env) {
  const out = [];
  let cursor;
  do {
    const res = await env.EDITIONS.list({ cursor });
    for (const k of res.keys) {
      const ed = await env.EDITIONS.get(k.name, 'json');
      if (ed && ed.active) out.push({ id: k.name, ...ed });
    }
    cursor = res.list_complete ? null : res.cursor;
  } while (cursor);
  return out;
}
export function isOpen(ed) {
  if (!ed || !ed.active) return false;
  if (ed.accessUntil) {
    // Abierta hasta el FINAL del día accessUntil (America/Santiago ≈ UTC-3/-4; usamos
    // fin de día UTC para ser generosos y no cortar antes de tiempo).
    const end = Date.parse(ed.accessUntil + 'T23:59:59Z');
    if (!Number.isNaN(end) && Date.now() > end) return false;
  }
  return true;
}
// Objeto público (sin codeHash) para inyectar en el cliente.
export function publicEdition(id, ed) {
  return {
    id,
    title: ed.title || id,
    reviewUrl: ed.reviewUrl || '',
    courses: Array.isArray(ed.courses) ? ed.courses : null,
    accessUntil: ed.accessUntil || '',
  };
}

// Resuelve la edición a partir de los segmentos del path (soporta id con grupo,
// ej. "2027/montessori-yerpun"). Devuelve { id, ed, rest } o null.
export async function resolveEditionFromParts(env, parts) {
  if (!parts.length) return null;
  const c1 = parts[0];
  let ed = await getEdition(env, c1);
  if (ed) return { id: c1, ed, rest: parts.slice(1) };
  if (parts.length >= 2) {
    const c2 = parts[0] + '/' + parts[1];
    ed = await getEdition(env, c2);
    if (ed) return { id: c2, ed, rest: parts.slice(2) };
  }
  return null;
}

// --- Rate limit de intentos fallidos de login (KV RATE_LIMIT) ---
const MAX_FAILS = 10;
const WINDOW_SEC = 3600;
export function clientIp(request) {
  return request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For') || 'unknown';
}
export async function rateState(env, ip) {
  if (!env.RATE_LIMIT) return { count: 0, blocked: false };
  const raw = await env.RATE_LIMIT.get('rl:' + ip, 'json');
  const now = Math.floor(Date.now() / 1000);
  if (!raw || (raw.resetAt && raw.resetAt < now)) return { count: 0, blocked: false };
  return { count: raw.count || 0, blocked: (raw.count || 0) >= MAX_FAILS, resetAt: raw.resetAt };
}
export async function registerFail(env, ip) {
  if (!env.RATE_LIMIT) return;
  const now = Math.floor(Date.now() / 1000);
  const cur = await env.RATE_LIMIT.get('rl:' + ip, 'json');
  let count = 1, resetAt = now + WINDOW_SEC;
  if (cur && cur.resetAt && cur.resetAt >= now) { count = (cur.count || 0) + 1; resetAt = cur.resetAt; }
  const ttl = Math.max(60, resetAt - now);
  await env.RATE_LIMIT.put('rl:' + ip, JSON.stringify({ count, resetAt }), { expirationTtl: ttl });
}

// --- Content-Type por extensión (lo decide el servidor, no R2) ---
export function contentTypeFor(key) {
  const ext = (key.split('.').pop() || '').toLowerCase();
  return {
    mp4: 'video/mp4', mov: 'video/quicktime', m4v: 'video/x-m4v',
    webp: 'image/webp', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png',
    json: 'application/json; charset=utf-8', zip: 'application/zip',
    // Formatos típicos de un producto digital (descarga).
    pdf: 'application/pdf', epub: 'application/epub+zip', mp3: 'audio/mpeg',
    svg: 'image/svg+xml', gif: 'image/gif',
  }[ext] || 'application/octet-stream';
}

// Verifica que `rest` no escape del prefijo de la edición.
export function safeRest(rest) {
  for (const seg of rest) {
    if (!seg || seg === '.' || seg === '..' || seg.indexOf('\\') >= 0) return false;
  }
  return true;
}
