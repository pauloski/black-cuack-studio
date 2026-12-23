/* ============================================================================
   functions/_lib/pagos.js — Lógica compartida de COBROS MENSUALES (Taller Animakids).

   El apoderado paga; cada alumno es un cupo. El cobro es CONSOLIDADO por apoderado
   y mes: un solo link, monto = mensualidad × nº de hijos activos (congelado al
   generar). Ver schema-pagos.sql.

   Reutiliza el mismo patrón de seguridad que la zona de familias: el link de pago
   es un token firmado por HMAC (no adivinable), con su propio secreto PAGOS_LINK_SECRET.
   ============================================================================ */

const enc = new TextEncoder();

/* --- RUT (módulo 11) -------------------------------------------------------
   Copiado de _lib/shipping.js a propósito: importarlo desde allí arrastra
   comunas.js (dataset grande) al bundle de cada endpoint de pagos, que no lo
   necesita. Son funciones puras y estables; mantener en sincronía ambas copias. */
export function cleanRut(rut) {
  return String(rut || '').toUpperCase().replace(/[^0-9K]/g, '');
}
function rutCheckDigit(body) {
  let sum = 0;
  let mul = 2;
  for (let i = body.length - 1; i >= 0; i--) {
    sum += Number(body[i]) * mul;
    mul = mul === 7 ? 2 : mul + 1;
  }
  const rest = 11 - (sum % 11);
  if (rest === 11) return '0';
  if (rest === 10) return 'K';
  return String(rest);
}
export function isValidRut(rut) {
  const clean = cleanRut(rut);
  if (clean.length < 8 || clean.length > 9) return false;
  const body = clean.slice(0, -1);
  const dv = clean.slice(-1);
  if (!/^\d+$/.test(body)) return false;
  return rutCheckDigit(body) === dv;
}
export function formatRut(rut) {
  const clean = cleanRut(rut);
  if (clean.length < 2) return clean;
  const body = clean.slice(0, -1);
  const dv = clean.slice(-1);
  return body.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + '-' + dv;
}

/* --- Crypto mínimo, autocontenido (mismo esquema que _lib/familias.js) --- */
function b64urlEncode(str) {
  return btoa(unescape(encodeURIComponent(str))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64urlDecode(str) {
  str = str.replace(/-/g, '+').replace(/_/g, '/');
  while (str.length % 4) str += '=';
  return decodeURIComponent(escape(atob(str)));
}
async function hmacHex(secret, message) {
  const key = await crypto.subtle.importKey('raw', enc.encode(String(secret)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(String(message)));
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, '0')).join('');
}
function timingSafeEqualHex(a, b) {
  a = String(a || ''); b = String(b || '');
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/* --- Link de pago firmado -------------------------------------------------- */
/* Firma el id de un cobro en un token opaco para el link personal del apoderado.
   No lleva expiración: la mensualidad sigue pagable todo el mes (y después queda
   como registro). Lo que protege es que el id no se pueda adivinar/alterar. */
export async function signLink(secret, cobroId) {
  const payload = b64urlEncode(JSON.stringify({ c: cobroId }));
  const sig = await hmacHex(secret, payload);
  return payload + '.' + sig;
}
/* Devuelve el cobroId si el token es válido, o null. */
export async function verifyLink(secret, token) {
  if (!token || token.indexOf('.') < 0) return null;
  const [payload, sig] = token.split('.');
  const expected = await hmacHex(secret, payload);
  if (!timingSafeEqualHex(sig, expected)) return null;
  try {
    const data = JSON.parse(b64urlDecode(payload));
    return data.c || null;
  } catch {
    return null;
  }
}

/* --- Periodo (mes de cobro) ------------------------------------------------ */
const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
export const PERIODO_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

/* Mes actual en hora de Chile, como 'YYYY-MM'. */
export function currentPeriodo(date = new Date(), tz = 'America/Santiago') {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit' }).formatToParts(date);
  const y = parts.find((p) => p.type === 'year').value;
  const m = parts.find((p) => p.type === 'month').value;
  return `${y}-${m}`;
}
/* '2027-03' → 'Marzo 2027'. */
export function periodLabel(periodo) {
  const [y, m] = String(periodo || '').split('-');
  const i = Number(m) - 1;
  return (MESES[i] || m || '?') + ' ' + (y || '');
}

/* --- Identificadores estables ---------------------------------------------- */
function stripAccents(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}
export function slug(s) {
  return stripAccents(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || 'x';
}
/* id del apoderado derivado del email (dedup natural entre filas de hermanos). */
export function apoderadoId(email) {
  return 'ap_' + slug(String(email || '').toLowerCase());
}

/* --- Monto -----------------------------------------------------------------
   Monto unitario de la mensualidad (CLP) desde el ambiente. Flow exige ≥ 350. */
export function mensualidadCLP(env) {
  const n = Math.round(Number(env.MENSUALIDAD_CLP));
  return Number.isFinite(n) && n > 0 ? n : NaN;
}

/* --- Acceso a datos (D1) --------------------------------------------------- */
/* Cobro + datos del apoderado (nombre/email/teléfono) para el link y el webhook. */
export async function getCobroJoin(db, id) {
  return db
    .prepare(
      `SELECT c.*, a.nombre AS apoderado_nombre, a.email AS apoderado_email, a.telefono AS apoderado_telefono
       FROM cobros c JOIN apoderados a ON a.id = c.apoderado_id
       WHERE c.id = ?`
    )
    .bind(id)
    .first();
}

/* Alta/actualización de un apoderado y SU set de alumnos (reemplaza el set).
   `ap` = { nombre, email, telefono?, activo?, alumnos: [{ nombre, curso? }] }.
   Idempotente por id (derivado del email): reimportar la Sheet no duplica. */
export async function upsertApoderado(db, ap) {
  const now = new Date().toISOString();
  const id = apoderadoId(ap.email);
  const stmts = [];
  const rut = ap.rut ? cleanRut(ap.rut) : null;
  stmts.push(
    db
      .prepare(
        `INSERT INTO apoderados (id, nombre, email, telefono, rut, activo, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           nombre = excluded.nombre, email = excluded.email,
           telefono = excluded.telefono, rut = excluded.rut, activo = excluded.activo,
           updated_at = excluded.updated_at`
      )
      .bind(id, ap.nombre, String(ap.email).toLowerCase(), ap.telefono || null, rut, ap.activo === 0 ? 0 : 1, now, now)
  );
  // Reemplazar el set de alumnos de ESTE apoderado (fuente de verdad = la Sheet).
  stmts.push(db.prepare('DELETE FROM alumnos WHERE apoderado_id = ?').bind(id));
  for (const al of Array.isArray(ap.alumnos) ? ap.alumnos : []) {
    if (!al || !al.nombre) continue;
    stmts.push(
      db
        .prepare('INSERT INTO alumnos (id, apoderado_id, nombre, curso, activo, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(id + ':' + slug(al.nombre), id, al.nombre, al.curso || null, al.activo === 0 ? 0 : 1, now)
    );
  }
  await db.batch(stmts);
  return { id };
}

/* Genera los cobros de un periodo para apoderados activos con ≥1 alumno activo.
   Idempotente: ON CONFLICT DO NOTHING → si el mes ya existe NO se re-genera (el
   monto queda congelado). montoUnit = mensualidad por alumno. */
export async function generatePeriodo(db, periodo, montoUnit) {
  const now = new Date().toISOString();
  const { results } = await db
    .prepare(
      `SELECT a.id AS apoderado_id, COUNT(al.id) AS n, GROUP_CONCAT(al.nombre, ', ') AS alumnos
       FROM apoderados a
       JOIN alumnos al ON al.apoderado_id = a.id AND al.activo = 1
       WHERE a.activo = 1
       GROUP BY a.id
       HAVING n >= 1`
    )
    .all();

  const stmts = [];
  for (const r of results || []) {
    const monto = montoUnit * Number(r.n);
    const id = r.apoderado_id + ':' + periodo;
    stmts.push(
      db
        .prepare(
          `INSERT INTO cobros (id, apoderado_id, periodo, n_alumnos, alumnos, monto, estado, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)
           ON CONFLICT(id) DO NOTHING`
        )
        .bind(id, r.apoderado_id, periodo, Number(r.n), r.alumnos, monto, now)
    );
  }
  if (stmts.length) await db.batch(stmts);
  return { candidatos: (results || []).length };
}

/* --- Portal por RUT -------------------------------------------------------- */
/* Busca al apoderado por RUT (normalizado) y devuelve TODOS sus cobros (para
   mostrar pendientes y el historial). null si no existe / inactivo. */
export async function lookupByRut(db, rut) {
  const r = cleanRut(rut);
  if (!r) return null;
  const ap = await db.prepare('SELECT * FROM apoderados WHERE rut = ? AND activo = 1').bind(r).first();
  if (!ap) return null;
  const { results } = await db
    .prepare('SELECT id, periodo, n_alumnos, alumnos, monto, estado, paid_at FROM cobros WHERE apoderado_id = ? ORDER BY periodo DESC')
    .bind(ap.id)
    .all();
  return { apoderado: ap, cobros: results || [] };
}

/* Devuelve los cobros PENDIENTES de un apoderado entre los ids pedidos (valida
   pertenencia y que no estén pagados). Base del pago múltiple por RUT. */
export async function pendingCobrosByIds(db, apoderadoId, ids) {
  const list = (Array.isArray(ids) ? ids : []).filter(Boolean);
  if (!list.length) return [];
  const marks = list.map(() => '?').join(',');
  const { results } = await db
    .prepare(`SELECT * FROM cobros WHERE apoderado_id = ? AND estado != 'paid' AND id IN (${marks})`)
    .bind(apoderadoId, ...list)
    .all();
  return results || [];
}
