#!/usr/bin/env node
/* ============================================================================
   survey-export.mjs — Descarga y consolida las respuestas de la encuesta de
   una edición (guardadas como un JSON por respuesta en R2) a un CSV y un JSON.

   Uso:   node survey-export.mjs --edition 2026 [--bucket bqs-familias] [--out ./export]
   Entorno:  R2_ACCOUNT_ID, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY
   ============================================================================ */
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, run, capture, ensureDir } from './lib/common.mjs';

const args = parseArgs(process.argv.slice(2));
const EDITION = args.edition;
const BUCKET = args.bucket || 'bqs-familias';
const OUT = path.resolve(args.out || path.join(path.dirname(new URL(import.meta.url).pathname), 'export', EDITION));
if (!EDITION) { console.error('Falta --edition'); process.exit(1); }
const acct = process.env.R2_ACCOUNT_ID;
if (!acct) { console.error('Falta R2_ACCOUNT_ID'); process.exit(1); }
const endpoint = `https://${acct}.r2.cloudflarestorage.com`;
const env = { AWS_REGION: 'auto', AWS_REQUEST_CHECKSUM_CALCULATION: 'WHEN_REQUIRED', AWS_RESPONSE_CHECKSUM_VALIDATION: 'WHEN_REQUIRED' };

ensureDir(OUT);
const localDir = path.join(OUT, 'raw');
ensureDir(localDir);
console.log('→ Descargando respuestas…');
run('aws', ['s3', 'sync', `s3://${BUCKET}/${EDITION}/survey/`, localDir, '--endpoint-url', endpoint], { env, allowFail: true });

const files = fs.existsSync(localDir) ? fs.readdirSync(localDir).filter((f) => f.endsWith('.json')) : [];
const rows = [];
for (const f of files) {
  try { rows.push(JSON.parse(fs.readFileSync(path.join(localDir, f), 'utf8'))); } catch {}
}
rows.sort((a, b) => String(a.submittedAt).localeCompare(String(b.submittedAt)));

const csvEsc = (v) => {
  const s = Array.isArray(v) ? v.join(' | ') : (v == null ? '' : String(v));
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};
const cols = ['submittedAt', 'curso', 'satisfaccion', 'cambios', 'cambiosOtro', 'inscribiria', 'recomendacion', 'mejoraria'];
const header = cols.join(',');
const lines = rows.map((r) => cols.map((c) => csvEsc(r[c])).join(','));
fs.writeFileSync(path.join(OUT, 'respuestas.csv'), [header, ...lines].join('\n') + '\n');
fs.writeFileSync(path.join(OUT, 'respuestas.json'), JSON.stringify(rows, null, 2));

console.log(`\n✓ ${rows.length} respuestas exportadas a:`);
console.log('  ' + path.join(OUT, 'respuestas.csv'));
console.log('  ' + path.join(OUT, 'respuestas.json'));
