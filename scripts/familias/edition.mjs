#!/usr/bin/env node
/* ============================================================================
   edition.mjs — Administra ediciones de la Zona de familias en el KV EDITIONS.

   Comandos:
     node edition.mjs create <id>     Crea una edición (pide título, código, fecha)
     node edition.mjs set-code <id>   Cambia el código de una edición existente
     node edition.mjs close <id>      Cierra el acceso (active:false)
     node edition.mjs list            Lista ediciones (nunca muestra el código ni el hash)

   El código NUNCA se guarda en texto: solo su HMAC-SHA256 con COOKIE_SECRET.

   Entorno necesario:
     COOKIE_SECRET       (el mismo secreto que las Pages Functions en Cloudflare)
     EDITIONS_NS_ID      ID del namespace KV EDITIONS (de `wrangler kv namespace create`)
   Requiere `wrangler` autenticado (wrangler login).
   ============================================================================ */
import readline from 'node:readline';
import { parseArgs, run, codeHashHex } from './lib/common.mjs';

const args = parseArgs(process.argv.slice(2));
const [cmd, id] = args._;
const SECRET = process.env.COOKIE_SECRET;
const NS = process.env.EDITIONS_NS_ID;
const DEFAULT_REVIEW = 'https://g.page/r/CWxaMO4OUd34EBM/review';
const DEFAULT_COURSES = ['3° básico', '4° básico', '5° básico', '6° básico', 'Otro'];

function needEnv() {
  if (!NS) { console.error('Falta EDITIONS_NS_ID (ID del namespace KV EDITIONS).'); process.exit(1); }
}
function needSecret() {
  if (!SECRET) { console.error('Falta COOKIE_SECRET en el entorno.'); process.exit(1); }
}

function ask(q, { silent = false } = {}) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  if (silent) {
    // Oculta el eco de lo tecleado: solo imprime el prompt una vez.
    let printed = false;
    rl._writeToOutput = () => { if (!printed) { rl.output.write(q); printed = true; } };
  }
  return new Promise((resolve) => {
    rl.question(q, (a) => { rl.close(); if (silent) process.stdout.write('\n'); resolve(a.trim()); });
  });
}

function kvGet(key) {
  const r = run('wrangler', ['kv', 'key', 'get', key, '--namespace-id', NS], { quiet: true, allowFail: true });
  if (r.status !== 0) return null;
  try { return JSON.parse(r.stdout); } catch { return null; }
}
function kvPut(key, valObj) {
  run('wrangler', ['kv', 'key', 'put', key, JSON.stringify(valObj), '--namespace-id', NS], { quiet: true });
}
function kvListKeys() {
  const r = run('wrangler', ['kv', 'key', 'list', '--namespace-id', NS], { quiet: true, allowFail: true });
  if (r.status !== 0) return [];
  try { return JSON.parse(r.stdout).map((k) => k.name); } catch { return []; }
}

async function create() {
  needEnv(); needSecret();
  if (!id) { console.error('Uso: edition.mjs create <id>  (ej. 2026  o  2027/montessori-yerpun)'); process.exit(1); }
  if (kvGet(id)) { console.error(`La edición "${id}" ya existe. Usa set-code/close para modificarla.`); process.exit(1); }
  const title = await ask('Título (ej. Animakids 2026): ');
  const code = await ask('Código de acceso (se enviará por WhatsApp): ', { silent: true });
  const accessUntil = await ask('Acceso hasta (YYYY-MM-DD, ej. 2027-03-31): ');
  const reviewUrl = (await ask(`URL de reseña [${DEFAULT_REVIEW}]: `)) || DEFAULT_REVIEW;
  const val = {
    title: title || id,
    codeHash: codeHashHex(SECRET, code),
    accessUntil: accessUntil || '',
    reviewUrl,
    courses: DEFAULT_COURSES,
    active: true,
  };
  kvPut(id, val);
  console.log(`\n✓ Edición "${id}" creada (title="${val.title}", accessUntil=${val.accessUntil}).`);
  console.log(`  Link para las familias: /familias/${id}/`);
}

async function setCode() {
  needEnv(); needSecret();
  const cur = kvGet(id);
  if (!cur) { console.error(`No existe la edición "${id}".`); process.exit(1); }
  const code = await ask('Nuevo código: ', { silent: true });
  cur.codeHash = codeHashHex(SECRET, code);
  kvPut(id, cur);
  console.log(`✓ Código actualizado para "${id}".`);
}

function close() {
  needEnv();
  const cur = kvGet(id);
  if (!cur) { console.error(`No existe la edición "${id}".`); process.exit(1); }
  cur.active = false;
  kvPut(id, cur);
  console.log(`✓ Edición "${id}" cerrada (active:false). El material deja de ser accesible.`);
}

function list() {
  needEnv();
  const keys = kvListKeys();
  if (!keys.length) { console.log('No hay ediciones.'); return; }
  console.log('\nID                               | activa | hasta       | título');
  console.log('---------------------------------+--------+-------------+------------------');
  for (const k of keys.sort()) {
    const v = kvGet(k) || {};
    console.log(`${k.padEnd(32)} | ${(v.active ? 'sí' : 'no').padEnd(6)} | ${(v.accessUntil || '-').padEnd(11)} | ${v.title || ''}`);
  }
}

(async () => {
  switch (cmd) {
    case 'create': await create(); break;
    case 'set-code': await setCode(); break;
    case 'close': close(); break;
    case 'list': list(); break;
    default:
      console.log('Comandos: create <id> | set-code <id> | close <id> | list');
      console.log('Entorno: COOKIE_SECRET, EDITIONS_NS_ID');
  }
})();
