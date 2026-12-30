/* POST /api/pagos/inscribir
   Inscripción pública (RESERVA SIN PAGO) a un taller tipo "evento".

   Body: { tallerId, apoderado:{ nombre, email, telefono?, rut? }, ninos:[{ nombre, edad? }] }

   Crea apoderado + alumnos + membresía activa, SIN generar cobro. La cuota y el link
   de pago se generan cuando el admin CONFIRMA el taller (al llegar al mínimo).
   No desactiva alumnos del mismo apoderado en otros talleres. */

import { json } from '../../_lib/flow.js';
import {
  getTaller, cuposEvento, upsertApoderado, setMembership, apoderadoId, slug, isValidRut,
} from '../../_lib/pagos.js';
import { sendEmail, emailConfigured } from '../../_lib/email.js';

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const clp = (n) => '$' + String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');

export async function onRequest({ request, env }) {
  if (request.method !== 'POST') return json({ error: 'Método no permitido.' }, 405);
  if (!env.ORDERS_DB) return json({ error: 'No disponible.' }, 503);

  let body;
  try { body = await request.json(); } catch { return json({ error: 'JSON inválido.' }, 400); }

  const t = await getTaller(env.ORDERS_DB, String(body?.tallerId || ''));
  if (!t || t.tipo !== 'evento' || t.activo !== 1) return json({ error: 'Taller no encontrado.' }, 404);
  if (t.inscripcion_abierta !== 1) return json({ error: 'Las inscripciones están cerradas.' }, 409);

  const ap = body?.apoderado || {};
  const nombre = String(ap.nombre || '').trim();
  const email = String(ap.email || '').trim().toLowerCase();
  const telefono = ap.telefono ? String(ap.telefono).trim() : null;
  const rutRaw = ap.rut ? String(ap.rut).trim() : '';
  if (!nombre) return json({ error: 'Falta tu nombre.' }, 400);
  if (!EMAIL_RE.test(email)) return json({ error: 'Revisa el email.' }, 400);
  if (!telefono) return json({ error: 'Falta el teléfono de contacto.' }, 400);
  if (!rutRaw) return json({ error: 'Falta el RUT del apoderado/a.' }, 400);
  if (!isValidRut(rutRaw)) return json({ error: 'El RUT no es válido.' }, 400);

  const ninos = (Array.isArray(body?.ninos) ? body.ninos : [])
    .map((n) => ({ nombre: String(n?.nombre || '').trim(), edad: n?.edad != null ? String(n.edad).trim() : '' }))
    .filter((n) => n.nombre);
  if (!ninos.length) return json({ error: 'Agrega al menos un niño o niña.' }, 400);

  // Cupo (contado en NIÑOS).
  const max = t.cupo_max || null;
  if (max) {
    const usados = await cuposEvento(env.ORDERS_DB, t.id);
    if (usados >= max) return json({ error: 'El taller está lleno.' }, 409);
    if (usados + ninos.length > max) {
      return json({ error: `Solo quedan ${max - usados} cupo(s) disponibles.`, cuposLibres: max - usados }, 409);
    }
  }

  const db = env.ORDERS_DB;
  const apId = apoderadoId(email);
  const now = new Date().toISOString();

  // 1) Apoderado — SIN pasar `alumnos` para no desactivar hijos de otros talleres.
  await upsertApoderado(db, { nombre, email, telefono, rut: rutRaw || null });

  // 2) Alumnos de ESTE taller (activos). No borra otros alumnos del apoderado.
  const alumnoIds = [];
  const stmts = [];
  for (const n of ninos) {
    const aid = apId + ':' + slug(n.nombre);
    alumnoIds.push(aid);
    stmts.push(db.prepare(
      `INSERT INTO alumnos (id, apoderado_id, nombre, curso, activo, created_at)
       VALUES (?,?,?,?,1,?)
       ON CONFLICT(id) DO UPDATE SET nombre=excluded.nombre, curso=excluded.curso, activo=1`
    ).bind(aid, apId, n.nombre, n.edad ? ('Edad ' + n.edad) : null, now));
  }
  if (stmts.length) await db.batch(stmts);

  // 3) Membresía (reserva). NO genera cobro todavía.
  await setMembership(db, { tallerId: t.id, apoderadoId: apId, descuento_pct: 0, beca_pct: 0, alumnoIds });

  // 4) Correo de confirmación de reserva (best-effort, no bloquea la inscripción).
  let emailed = false;
  if (emailConfigured(env)) {
    try {
      await sendReservaEmail(env, new URL(request.url).origin, { nombre, email, taller: t, ninos });
      emailed = true;
    } catch { /* la reserva ya quedó guardada */ }
  }

  return json({ ok: true, emailed });
}

/* Correo "reserva recibida" (branded, sin link de pago: aún no se cobra). */
async function sendReservaEmail(env, origin, { nombre, email, taller, ninos }) {
  const BRAND = '#F39200';
  const logo = origin + '/images/logo2.png';
  const lista = ninos.map((n) => `<li style="margin:2px 0">${esc(n.nombre)}${n.edad ? ` <span style="color:#8a8a84">· ${esc(n.edad)} años</span>` : ''}</li>`).join('');
  const detalle = [
    taller.fecha_desc ? `<tr><td style="padding:6px 0;color:#8a8a84;font-size:13px">Fechas</td><td style="padding:6px 0;text-align:right;font-weight:600">${esc(taller.fecha_desc)}</td></tr>` : '',
    taller.lugar ? `<tr><td style="padding:6px 0;color:#8a8a84;font-size:13px">Lugar</td><td style="padding:6px 0;text-align:right;font-weight:600">${esc(taller.lugar)}</td></tr>` : '',
    `<tr><td style="padding:6px 0;color:#8a8a84;font-size:13px">Valor por niño/a</td><td style="padding:6px 0;text-align:right;font-weight:600">${clp(taller.monto)}</td></tr>`,
  ].join('');

  const html = `<!DOCTYPE html><html lang="es"><body style="margin:0;background:#f4f4f2;font-family:'Segoe UI',Arial,sans-serif;color:#2a2a28">
  <div style="max-width:560px;margin:0 auto;padding:28px 16px">
    <div style="text-align:center;margin-bottom:18px"><img src="${esc(logo)}" alt="BlackQuack" width="120" style="max-width:120px;height:auto"></div>
    <div style="background:#fff;border-radius:16px;overflow:hidden;border:1px solid #ececea">
      <div style="background:${BRAND};padding:22px 28px"><h1 style="margin:0;color:#fff;font-size:20px">¡Reserva recibida! 🎉</h1></div>
      <div style="padding:26px 28px">
        <p style="margin:0 0 14px;font-size:15px;line-height:1.6">Hola ${esc(nombre)}, guardamos tu reserva para <b>${esc(taller.nombre)}</b>.</p>
        <p style="margin:0 0 14px;font-size:14px;line-height:1.6;color:#555">Inscribiste a:</p>
        <ul style="margin:0 0 18px;padding-left:20px;font-size:14px">${lista}</ul>
        <table style="width:100%;border-collapse:collapse;border-top:1px solid #ececea;border-bottom:1px solid #ececea;font-size:14px">${detalle}</table>
        <div style="background:#fff8ee;border:1px solid #f6e2c4;border-radius:12px;padding:14px 16px;margin:18px 0 6px">
          <p style="margin:0;font-size:14px;line-height:1.6"><b>¿Y ahora?</b> Esto es una <b>reserva</b>, todavía no se paga. Cuando confirmemos el cupo mínimo te enviaremos el <b>link de pago</b> para asegurar el lugar. Si el taller no se realiza, tu reserva simplemente se libera sin ningún cobro.</p>
        </div>
      </div>
    </div>
    <p style="text-align:center;color:#8a8a84;font-size:12px;margin:18px 0 0">¿Dudas? Escríbenos a <a href="mailto:contacto@blackquack.cl" style="color:${BRAND};text-decoration:none;font-weight:600">contacto@blackquack.cl</a></p>
  </div></body></html>`;

  const text = `¡Reserva recibida! Hola ${nombre}, guardamos tu reserva para ${taller.nombre}.
Inscritos: ${ninos.map((n) => n.nombre + (n.edad ? ` (${n.edad} años)` : '')).join(', ')}
${taller.fecha_desc ? 'Fechas: ' + taller.fecha_desc + '\n' : ''}Valor por niño/a: ${clp(taller.monto)}
Esto es una reserva: todavía no se paga. Cuando confirmemos el cupo mínimo te enviaremos el link de pago. Si el taller no se realiza, la reserva se libera sin cobro.
Dudas: contacto@blackquack.cl`;

  return sendEmail(env, { to: email, subject: `Reserva recibida · ${taller.nombre}`, html, text });
}
