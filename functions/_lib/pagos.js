/* ============================================================================
   functions/_lib/pagos.js — Lógica compartida de COBROS MENSUALES.

   Modelo: apoderados GLOBALES ─< alumnos ; membresias (apoderado⇄taller) con
   su set de alumnos, descuento y beca. El cobro es consolidado por apoderado,
   taller y mes: un link, monto = (mensualidad × nº hijos del taller) con
   descuento y beca aplicados; congelado al pagar. Ver schema-pagos.sql.

   El link de pago es un token firmado por HMAC (no adivinable), con su propio
   secreto PAGOS_LINK_SECRET (mismo patrón que la zona de familias).
   ============================================================================ */

const enc = new TextEncoder();

/* --- RUT (módulo 11) — copiado de _lib/shipping.js (evita arrastrar comunas.js) */
export function cleanRut(rut) {
  return String(rut || '').toUpperCase().replace(/[^0-9K]/g, '');
}
function rutCheckDigit(body) {
  let sum = 0, mul = 2;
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
export async function signLink(secret, cobroId) {
  const payload = b64urlEncode(JSON.stringify({ c: cobroId }));
  const sig = await hmacHex(secret, payload);
  return payload + '.' + sig;
}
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

export function currentPeriodo(date = new Date(), tz = 'America/Santiago') {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit' }).formatToParts(date);
  const y = parts.find((p) => p.type === 'year').value;
  const m = parts.find((p) => p.type === 'month').value;
  return `${y}-${m}`;
}
export function periodLabel(periodo) {
  const [y, m] = String(periodo || '').split('-');
  const i = Number(m) - 1;
  return (MESES[i] || m || '?') + ' ' + (y || '');
}
export function periodRange(inicio, fin) {
  if (!PERIODO_RE.test(inicio) || !PERIODO_RE.test(fin)) return [];
  const out = [];
  let [y, m] = inicio.split('-').map(Number);
  const [fy, fm] = fin.split('-').map(Number);
  let guard = 0;
  while ((y < fy || (y === fy && m <= fm)) && guard++ < 240) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m++; if (m > 12) { m = 1; y++; }
  }
  return out;
}

/* --- Identificadores estables ---------------------------------------------- */
function stripAccents(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}
export function slug(s) {
  return stripAccents(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || 'x';
}
/* id del apoderado: GLOBAL, derivado del email → dedup natural. */
export function apoderadoId(email) {
  return 'ap_' + slug(String(email || '').toLowerCase());
}
export function membresiaId(tallerId, apId) {
  return String(tallerId) + ':' + String(apId);
}
export function cobroId(tallerId, apId, periodo) {
  return String(tallerId) + ':' + String(apId) + ':' + periodo;
}

/* --- Montos (descuento % + beca) ------------------------------------------- */
export function clampPct(v) {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(Math.max(n, 0), 100) : 0;
}
/* Beca aplica si beca_pct>0 y el periodo cae en el rango (rango vacío = todo el taller). */
export function becaAplica(periodo, becaPct, desde, hasta) {
  if (!(Number(becaPct) > 0)) return false;
  if (desde && periodo < desde) return false;
  if (hasta && periodo > hasta) return false;
  return true;
}
export function montoAjustado(base, descuentoPct, becaPct) {
  const d = clampPct(descuentoPct), b = clampPct(becaPct);
  return Math.max(0, Math.round(Number(base) * (1 - d / 100) * (1 - b / 100)));
}

/* --- Alerta de vencimiento (3 niveles) ------------------------------------- */
export function pagoAlerta(periodo, diaVenc, estado, now = new Date()) {
  if (estado === 'paid' || estado === 'paused' || estado === 'exento') return { nivel: 0, label: '' };
  const dia = Math.min(Math.max(Number(diaVenc) || 5, 1), 28);
  const due = Date.parse(`${periodo}-${String(dia).padStart(2, '0')}T23:59:59-03:00`);
  if (Number.isNaN(due)) return { nivel: 0, label: '' };
  const days = (due - now.getTime()) / 86400000;
  if (days < 0) return { nivel: 3, label: 'Fuera de plazo' };
  if (days <= 2) return { nivel: 2, label: 'Vence pronto' };
  if (days <= 5) return { nivel: 1, label: 'Por vencer' };
  return { nivel: 0, label: '' };
}
export function vencimientoISO(periodo, diaVenc) {
  const dia = Math.min(Math.max(Number(diaVenc) || 5, 1), 28);
  return `${periodo}-${String(dia).padStart(2, '0')}`;
}
/* Suma días a una fecha YYYY-MM-DD y devuelve YYYY-MM-DD (UTC, sin saltos de TZ). */
export function addDaysISO(ymd, n) {
  const [y, m, d] = String(ymd).split('-').map(Number);
  const t = Date.UTC(y, m - 1, d) + Number(n || 0) * 86400000;
  return new Date(t).toISOString().slice(0, 10);
}
/* Offset en días (relativo al vencimiento) inferido del texto del "momento".
   "3 días antes" → -3, "1 día de atraso" → +1, "fecha de pago/límite" → 0. */
export function momentoOffset(momento, idx = 0) {
  const s = String(momento || '').toLowerCase();
  const num = (s.match(/(\d+)/) || [])[1];
  if (/antes|previo/.test(s) && num) return -Number(num);
  if (/(atraso|vencid|despu[eé]s)/.test(s) && num) return Number(num);
  if (/l[ií]mite|pago|vence|hoy/.test(s)) return 0;
  return [-3, 0, 0, 1, 4][idx] ?? 0;
}
/* Fecha concreta (YYYY-MM-DD) de un hito. Modelo recomendado (4 hitos):
   pago anticipado (día 1 − 3), inicio de mes (día 1), día 3, día de vencimiento (D).
   También soporta "X días antes" (D−X) y "X días de atraso" (D+X, compat). */
export function hitoDate(periodo, venc, momento, idx = 0) {
  const s = String(momento || '').toLowerCase();
  const num = (s.match(/(\d+)/) || [])[1];
  const dia1 = `${periodo}-01`;
  const mid = () => (`${periodo}-03` < venc ? `${periodo}-03` : addDaysISO(venc, -2));
  if (/anticipad/.test(s)) return addDaysISO(dia1, -3);
  if (/inicio|principio|comienzo|primer\s*d[ií]a|d[ií]a\s*1\b/.test(s)) return dia1;
  if (/(atraso|vencid|despu[eé]s)/.test(s) && num) return addDaysISO(venc, +num);
  if (/(vence|vencimiento|l[ií]mite|pago|hoy)/.test(s)) return venc;
  if (/d[ií]a\s*3|mitad|tercer/.test(s)) return mid();
  if (/(antes|por\s*vencer|pr[oó]xim)/.test(s)) { const n = num ? +num : 2; return addDaysISO(venc, -n); }
  return [addDaysISO(dia1, -3), dia1, mid(), venc][idx] || dia1;
}
/* Agenda CANÓNICA de los 4 recordatorios recomendados de un periodo. Las fechas son
   FIJAS (no dependen de las plantillas guardadas, que el usuario puede editar):
   1) Pago anticipado = día 1 − 3; 2) Inicio de mes = día 1; 3) Día 3 (clamp < venc);
   4) Día de vencimiento = D. offset = días relativos al vencimiento (solo etiquetas). */
export function reminderSchedule(periodo, diaVenc) {
  const venc = vencimientoISO(periodo, diaVenc);
  const dia1 = `${periodo}-01`;
  const dia3 = `${periodo}-03` < venc ? `${periodo}-03` : addDaysISO(venc, -2);
  const hitos = [
    { momento: 'Pago anticipado', fecha: addDaysISO(dia1, -3) },
    { momento: 'Inicio de mes', fecha: dia1 },
    { momento: 'Día 3', fecha: dia3 },
    { momento: 'Día de vencimiento', fecha: venc },
  ];
  return hitos.map((h) => ({
    momento: h.momento,
    offset: Math.round((Date.parse(h.fecha + 'T12:00:00Z') - Date.parse(venc + 'T12:00:00Z')) / 86400000),
    fecha: h.fecha,
  }));
}
/* Normaliza la secuencia de recordatorios de grupo a EXACTAMENTE los 4 recomendados.
   Descarta mensajes de "atraso" (esos van 1:1) y, si no quedan 4, usa el default.
   Así los talleres con secuencias viejas guardadas muestran igual los 4 correctos. */
export function normalizaSecuencia(secuencia) {
  const grupo = (Array.isArray(secuencia) ? secuencia : []).filter((t) => t && t.texto && !/atraso/i.test(t.momento || ''));
  return grupo.length === 4 ? grupo : mensajesDefault().secuencia;
}
/* Frase de cuenta regresiva al vencimiento (d = días restantes = venc - hoy). */
export function cuentaPhrase(d) {
  const n = Math.round(Number(d));
  if (!Number.isFinite(n)) return '';
  if (n > 1) return `Quedan ${n} días`;
  if (n === 1) return 'Queda 1 día';
  if (n === 0) return 'Hoy es el último día';
  return 'El plazo ya venció';
}

/* --- Mensajes de cobranza (plantillas por taller) -------------------------- */
/* Propuesta predefinida (editable por taller). `grupo` y `personal` se usan en los
   botones manuales de WhatsApp; `secuencia` documenta/alimenta la automatización. */
export function mensajesDefault() {
  return {
    grupo: 'Hola familias 👋 Este mes corresponde el pago de la mensualidad de {{taller}} ({{mes}}). Pueden pagarla fácil con su RUT aquí: {{link}} ¡Gracias!',
    personal: 'Hola {{nombre}} 👋 Tu cuota de {{mes}} de {{taller}} está pendiente. Puedes regularizarla aquí (tu RUT ya viene cargado): {{link}}',
    secuencia: [
      { momento: 'Pago anticipado', texto: 'Hola familias 👋 Ya pueden adelantar el pago de la mensualidad de {{mes}} del {{taller}}. Si quieren dejarlo listo, paguen con su RUT aquí: {{link}} 💡 Guarden este link: les sirve todos los meses para pagar con su RUT.' },
      { momento: 'Inicio de mes', texto: 'Hola familias 👋 Les recordamos el pago de la mensualidad de {{mes}} del {{taller}} (vence el {{fecha}}). Pueden pagarla fácil con su RUT aquí: {{link}} ¡Gracias!' },
      { momento: 'Día 3', texto: 'Hola familias 👋 Quedan 2 días para el vencimiento de la mensualidad de {{mes}} del {{taller}} (vence el {{fecha}}). Pueden pagar con su RUT aquí: {{link}}' },
      { momento: 'Día de vencimiento', texto: 'Hola familias 👋 Hoy vence la mensualidad de {{mes}} del {{taller}}. Es el último día para pagar sin atraso: {{link}}' },
    ],
  };
}
export function parseMensajes(json) {
  const def = mensajesDefault();
  if (!json) return def;
  try {
    const m = typeof json === 'string' ? JSON.parse(json) : json;
    return {
      grupo: typeof m.grupo === 'string' ? m.grupo : def.grupo,
      personal: typeof m.personal === 'string' ? m.personal : def.personal,
      secuencia: Array.isArray(m.secuencia) && m.secuencia.length ? m.secuencia : def.secuencia,
    };
  } catch { return def; }
}
export function renderPlantilla(txt, vars = {}) {
  return String(txt || '').replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k) => (vars[k] != null ? String(vars[k]) : ''));
}
/* Normaliza un teléfono chileno a formato wa.me (sin +, con prefijo país 56). */
export function waPhone(tel) {
  let d = String(tel || '').replace(/[^0-9]/g, '');
  if (!d) return '';
  if (d.startsWith('56')) return d;
  if (d.length === 9 && d.startsWith('9')) return '56' + d;
  if (d.length === 8) return '569' + d;
  return d;
}

/* --- Acceso a datos (D1) --------------------------------------------------- */
export async function getCobroJoin(db, id) {
  return db
    .prepare(
      `SELECT c.*, a.nombre AS apoderado_nombre, a.email AS apoderado_email, a.telefono AS apoderado_telefono,
              t.nombre AS taller_nombre, t.dia_vencimiento AS dia_vencimiento
       FROM cobros c
       JOIN apoderados a ON a.id = c.apoderado_id
       LEFT JOIN talleres t ON t.id = c.taller_id
       WHERE c.id = ?`
    )
    .bind(id)
    .first();
}

export async function getTaller(db, id) {
  return db.prepare('SELECT * FROM talleres WHERE id = ?').bind(id).first();
}
export async function listTalleres(db) {
  const { results } = await db.prepare('SELECT * FROM talleres ORDER BY created_at DESC').all();
  return results || [];
}
export async function getApoderado(db, id) {
  return db.prepare('SELECT * FROM apoderados WHERE id = ?').bind(id).first();
}

/* Cupo usado de un taller "evento", contado en NIÑOS activos (no familias):
   suma los alumnos activos de todas las membresías activas del taller. */
export async function cuposEvento(db, tallerId) {
  const r = await db.prepare(
    `SELECT COUNT(*) n FROM membresia_alumnos ma
     JOIN membresias m ON m.id = ma.membresia_id AND m.activo = 1
     JOIN alumnos al ON al.id = ma.alumno_id AND al.activo = 1
     WHERE m.taller_id = ?`
  ).bind(tallerId).first();
  return r?.n || 0;
}

/* Snapshot público de un taller tipo "evento" (pago único): datos + cupos en
   vivo, sin exponer apoderados. Lo usan /api/pagos/evento y el render de landing.
   Devuelve null si no existe o no es un evento activo. */
export async function eventoSnapshot(db, id) {
  const t = await getTaller(db, id);
  if (!t || t.tipo !== 'evento' || t.activo !== 1) return null;
  const usados = await cuposEvento(db, t.id);
  const max = t.cupo_max || null;
  const libres = max ? Math.max(0, max - usados) : null;
  const lleno = max ? usados >= max : false;
  const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' }); // YYYY-MM-DD
  const vencida = !!(t.fecha_limite && hoy > t.fecha_limite);
  return {
    taller: {
      id: t.id, nombre: t.nombre, fecha_desc: t.fecha_desc, lugar: t.lugar,
      descripcion: t.descripcion, monto: t.monto, cupo_min: t.cupo_min, cupo_max: max,
      fecha_inicio: t.fecha_inicio, fecha_fin: t.fecha_fin, hora_inicio: t.hora_inicio,
      hora_fin: t.hora_fin, fecha_limite: t.fecha_limite,
    },
    cuposUsados: usados, cuposLibres: libres, lleno, vencida,
    abierta: t.inscripcion_abierta === 1 && !lleno && !vencida,
  };
}

/* Alta/edición de un apoderado GLOBAL y su set de hijos.
   `ap` = { nombre, email, telefono?, rut?, activo?, alumnos: [{nombre, curso?}] }.
   Los hijos no listados quedan inactivos (no se borran → conserva historial/membresías). */
export async function upsertApoderado(db, ap) {
  const now = new Date().toISOString();
  const id = apoderadoId(ap.email);
  const rut = ap.rut ? cleanRut(ap.rut) : null;
  const stmts = [];
  stmts.push(
    db.prepare(
      `INSERT INTO apoderados (id, nombre, email, telefono, rut, activo, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET nombre=excluded.nombre, email=excluded.email,
         telefono=excluded.telefono, rut=excluded.rut, activo=excluded.activo, updated_at=excluded.updated_at`
    ).bind(id, ap.nombre, String(ap.email).toLowerCase(), ap.telefono || null, rut, ap.activo === 0 ? 0 : 1, now, now)
  );
  if (Array.isArray(ap.alumnos)) {
    stmts.push(db.prepare('UPDATE alumnos SET activo = 0 WHERE apoderado_id = ?').bind(id));
    for (const al of ap.alumnos) {
      if (!al || !al.nombre) continue;
      stmts.push(
        db.prepare(
          `INSERT INTO alumnos (id, apoderado_id, nombre, curso, activo, created_at)
           VALUES (?, ?, ?, ?, 1, ?)
           ON CONFLICT(id) DO UPDATE SET nombre=excluded.nombre, curso=excluded.curso, activo=1`
        ).bind(id + ':' + slug(al.nombre), id, al.nombre, al.curso || null, now)
      );
    }
  }
  await db.batch(stmts);
  return { id };
}

/* Hijos activos de un apoderado. */
export async function listAlumnos(db, apoderadoId) {
  const { results } = await db.prepare('SELECT id, nombre, curso FROM alumnos WHERE apoderado_id = ? AND activo = 1 ORDER BY nombre').bind(apoderadoId).all();
  return results || [];
}

/* Crea/actualiza una membresía (apoderado en un taller) y, si se pasan, sus hijos.
   `m` = { tallerId, apoderadoId, descuento_pct?, beca_pct?, beca_desde?, beca_hasta?, alumnoIds? } */
export async function setMembership(db, m) {
  const now = new Date().toISOString();
  const id = membresiaId(m.tallerId, m.apoderadoId);
  const stmts = [];
  stmts.push(
    db.prepare(
      `INSERT INTO membresias (id, taller_id, apoderado_id, descuento_pct, beca_pct, beca_desde, beca_hasta, activo, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
       ON CONFLICT(id) DO UPDATE SET descuento_pct=excluded.descuento_pct, beca_pct=excluded.beca_pct,
         beca_desde=excluded.beca_desde, beca_hasta=excluded.beca_hasta, activo=1`
    ).bind(id, m.tallerId, m.apoderadoId, clampPct(m.descuento_pct), clampPct(m.beca_pct), m.beca_desde || null, m.beca_hasta || null, now)
  );
  if (Array.isArray(m.alumnoIds)) {
    stmts.push(db.prepare('DELETE FROM membresia_alumnos WHERE membresia_id = ?').bind(id));
    for (const aid of m.alumnoIds) {
      stmts.push(db.prepare('INSERT OR IGNORE INTO membresia_alumnos (membresia_id, alumno_id) VALUES (?, ?)').bind(id, aid));
    }
  }
  await db.batch(stmts);
  return { id };
}

/* Quita un apoderado de un taller: borra membresía, sus hijos de ese taller y los
   cobros NO pagados. Conserva lo pagado (historial: "pagó aquí y se cambió"). */
export async function removeMembership(db, tallerId, apoderadoId) {
  const id = membresiaId(tallerId, apoderadoId);
  await db.batch([
    db.prepare('DELETE FROM membresia_alumnos WHERE membresia_id = ?').bind(id),
    db.prepare('DELETE FROM membresias WHERE id = ?').bind(id),
    db.prepare("DELETE FROM cobros WHERE taller_id = ? AND apoderado_id = ? AND estado != 'paid'").bind(tallerId, apoderadoId),
  ]);
}

/* Genera/actualiza automáticamente los cobros de un taller (todo su rango) para
   todas sus membresías activas con ≥1 hijo. Idempotente: lo PAGADO queda intacto;
   lo pendiente se recalcula (monto, descuento, beca). opts.apoderadoId → solo uno. */
export async function syncTaller(db, taller, opts = {}) {
  const periodos = periodRange(taller.mes_inicio, taller.mes_fin);
  if (!periodos.length) return { cobros: 0 };
  let q =
    `SELECT m.apoderado_id, m.descuento_pct, m.beca_pct, m.beca_desde, m.beca_hasta,
            COUNT(al.id) AS n, GROUP_CONCAT(al.nombre, ', ') AS alumnos
     FROM membresias m
     JOIN membresia_alumnos ma ON ma.membresia_id = m.id
     JOIN alumnos al ON al.id = ma.alumno_id AND al.activo = 1
     JOIN apoderados a ON a.id = m.apoderado_id AND a.activo = 1
     WHERE m.taller_id = ? AND m.activo = 1`;
  const binds = [taller.id];
  if (opts.apoderadoId) { q += ' AND m.apoderado_id = ?'; binds.push(opts.apoderadoId); }
  q += ' GROUP BY m.id HAVING n >= 1';
  const { results } = await db.prepare(q).bind(...binds).all();

  const now = new Date().toISOString();
  const stmts = [];
  for (const r of results || []) {
    const base = Number(taller.monto) * Number(r.n);
    const desc = clampPct(r.descuento_pct);
    for (const per of periodos) {
      const beca = becaAplica(per, r.beca_pct, r.beca_desde, r.beca_hasta) ? clampPct(r.beca_pct) : 0;
      const monto = montoAjustado(base, desc, beca);
      const estado = monto <= 0 ? 'exento' : 'pending';
      const id = cobroId(taller.id, r.apoderado_id, per);
      stmts.push(
        db.prepare(
          `INSERT INTO cobros (id, apoderado_id, taller_id, periodo, n_alumnos, alumnos, monto_base, descuento_pct, beca_pct, monto, estado, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             n_alumnos=excluded.n_alumnos, alumnos=excluded.alumnos, monto_base=excluded.monto_base,
             descuento_pct=excluded.descuento_pct, beca_pct=excluded.beca_pct, monto=excluded.monto,
             estado=CASE WHEN cobros.estado='paused' THEN 'paused' ELSE excluded.estado END
           WHERE cobros.estado != 'paid'`
        ).bind(id, r.apoderado_id, taller.id, per, Number(r.n), r.alumnos, base, desc, beca, monto, estado, now)
      );
    }
  }
  if (stmts.length) await db.batch(stmts);
  return { cobros: stmts.length };
}

/* --- Portal por RUT -------------------------------------------------------- */
export async function lookupByRut(db, rut) {
  const r = cleanRut(rut);
  if (!r) return null;
  const ap = await db.prepare('SELECT * FROM apoderados WHERE rut = ? AND activo = 1').bind(r).first();
  if (!ap) return null;
  const { results: cobros } = await db
    .prepare(
      `SELECT c.id, c.taller_id, c.periodo, c.n_alumnos, c.alumnos, c.monto, c.estado, c.paid_at,
              t.nombre AS taller_nombre, t.mes_inicio, t.mes_fin, t.dia_vencimiento
       FROM cobros c LEFT JOIN talleres t ON t.id = c.taller_id
       WHERE c.apoderado_id = ? ORDER BY c.periodo DESC`
    )
    .bind(ap.id)
    .all();
  return { nombre: ap.nombre, email: ap.email, rut: ap.rut, cobros: cobros || [] };
}

export async function pendingCobrosForRut(db, rut, ids) {
  const r = cleanRut(rut);
  const list = (Array.isArray(ids) ? ids : []).filter(Boolean);
  if (!r || !list.length) return [];
  const marks = list.map(() => '?').join(',');
  const { results } = await db
    .prepare(
      `SELECT c.*, a.email AS apoderado_email, a.nombre AS apoderado_nombre, t.nombre AS taller_nombre
       FROM cobros c JOIN apoderados a ON a.id = c.apoderado_id
       LEFT JOIN talleres t ON t.id = c.taller_id
       WHERE a.rut = ? AND a.activo = 1 AND c.estado IN ('pending','overdue') AND c.id IN (${marks})`
    )
    .bind(r, ...list)
    .all();
  return results || [];
}
