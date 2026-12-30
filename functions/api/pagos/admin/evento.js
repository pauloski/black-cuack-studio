/* /api/pagos/admin/evento   (header x-admin-secret)

   GET ?id=<id>                 → detalle del evento: reservas (familias+niños),
                                  cupos vs mínimo/máximo, estado (reservando/confirmado).
   POST { op:'confirmar', id }   → genera la cuota única (syncTaller), cierra inscripción
                                  y devuelve/envía los links de pago a cada reserva.
   POST { op:'toggle', id, abierta } → abre/cierra inscripciones.
   POST { op:'cancelar', id }    → marca el evento inactivo y cierra inscripción.

   Reprogramar = editar las fechas con el formulario normal (op 'save' de taller.js). */

import { json } from '../../../_lib/flow.js';
import { requireAdmin } from '../../../_lib/admin-auth.js';
import { getTaller, syncTaller, signLink, formatRut, waPhone } from '../../../_lib/pagos.js';
import { sendEmail, emailConfigured } from '../../../_lib/email.js';

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const clp = (n) => '$' + String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');

export async function onRequest({ request, env }) {
  if (!env.ORDERS_DB) return json({ error: 'D1 no disponible.' }, 503);
  const denied = requireAdmin(request, env);
  if (denied) return denied;
  const db = env.ORDERS_DB;
  const url = new URL(request.url);

  if (request.method === 'GET') {
    return eventoDetail(db, env, url.origin, url.searchParams.get('id') || '');
  }
  if (request.method !== 'POST') return json({ error: 'Método no permitido.' }, 405);

  let body;
  try { body = await request.json(); } catch { return json({ error: 'JSON inválido.' }, 400); }
  const op = String(body?.op || '');
  const id = String(body?.id || '');
  const t = await getTaller(db, id);
  if (!t || t.tipo !== 'evento') return json({ error: 'Evento no encontrado.' }, 404);

  if (op === 'toggle') {
    const abierta = body.abierta ? 1 : 0;
    await db.prepare('UPDATE talleres SET inscripcion_abierta=? WHERE id=?').bind(abierta, id).run();
    return json({ ok: true, inscripcion_abierta: abierta });
  }

  if (op === 'cancelar') {
    await db.prepare('UPDATE talleres SET activo=0, inscripcion_abierta=0 WHERE id=?').bind(id).run();
    return json({ ok: true, cancelado: true });
  }

  if (op === 'confirmar') {
    // 1) Genera la cuota única por familia y cierra inscripción.
    await syncTaller(db, t);
    await db.prepare('UPDATE talleres SET inscripcion_abierta=0 WHERE id=?').bind(id).run();
    // 2) Links de pago + envío por correo (y textos listos para WhatsApp).
    const periodo = t.mes_inicio;
    const { results } = await db.prepare(
      `SELECT c.id, c.monto, c.estado, a.nombre, a.email, a.telefono, a.rut
       FROM cobros c JOIN apoderados a ON a.id = c.apoderado_id
       WHERE c.taller_id = ? AND c.periodo = ? AND c.estado IN ('pending','overdue')
       ORDER BY a.nombre`
    ).bind(id, periodo).all();
    const secret = env.PAGOS_LINK_SECRET;
    const out = [];
    for (const r of results || []) {
      const payLink = secret
        ? url.origin + '/animakids/pagos?c=' + encodeURIComponent(await signLink(secret, r.id))
        : (r.rut ? url.origin + '/animakids/pagos?rut=' + encodeURIComponent(formatRut(r.rut)) : url.origin + '/animakids/pagos');
      let emailed = false;
      if (emailConfigured(env) && r.email) {
        try { await sendPagoEvento(env, { nombre: r.nombre, email: r.email, taller: t, monto: r.monto, payLink }); emailed = true; } catch { /* no bloquea */ }
      }
      const fono = waPhone(r.telefono);
      const waText = `Hola ${r.nombre} 👋 ¡${t.nombre} está confirmado! Asegura el cupo pagando aquí: ${payLink}`;
      out.push({
        nombre: r.nombre, email: r.email, monto: r.monto, payLink, emailed,
        waHref: fono ? 'https://wa.me/' + fono + '?text=' + encodeURIComponent(waText) : null, waText,
      });
    }
    return json({ ok: true, enviados: out.length, pagos: out });
  }

  return json({ error: 'Operación desconocida.' }, 400);
}

async function eventoDetail(db, env, origin, id) {
  const t = await getTaller(db, id);
  if (!t || t.tipo !== 'evento') return json({ error: 'Evento no encontrado.' }, 404);
  const periodo = t.mes_inicio;
  const { results } = await db.prepare(
    `SELECT m.apoderado_id, m.created_at, a.nombre, a.email, a.telefono, a.rut,
       (SELECT GROUP_CONCAT(al.nombre, ', ') FROM membresia_alumnos ma JOIN alumnos al ON al.id=ma.alumno_id AND al.activo=1 WHERE ma.membresia_id=m.id) alumnos,
       (SELECT COUNT(*) FROM membresia_alumnos ma JOIN alumnos al ON al.id=ma.alumno_id AND al.activo=1 WHERE ma.membresia_id=m.id) n_alumnos,
       (SELECT c.estado FROM cobros c WHERE c.taller_id=m.taller_id AND c.apoderado_id=m.apoderado_id AND c.periodo=? LIMIT 1) cobro_estado,
       (SELECT c.id FROM cobros c WHERE c.taller_id=m.taller_id AND c.apoderado_id=m.apoderado_id AND c.periodo=? LIMIT 1) cobro_id,
       (SELECT c.monto FROM cobros c WHERE c.taller_id=m.taller_id AND c.apoderado_id=m.apoderado_id AND c.periodo=? LIMIT 1) cobro_monto
     FROM membresias m JOIN apoderados a ON a.id = m.apoderado_id
     WHERE m.taller_id = ? AND m.activo = 1 ORDER BY m.created_at`
  ).bind(periodo, periodo, periodo, id).all();

  const secret = env.PAGOS_LINK_SECRET;
  const reservas = await Promise.all((results || []).map(async (r) => ({
    apoderado_id: r.apoderado_id, nombre: r.nombre, email: r.email, telefono: r.telefono,
    rut: r.rut, rutFmt: r.rut ? formatRut(r.rut) : null, created_at: r.created_at,
    alumnos: r.alumnos, n_alumnos: r.n_alumnos || 0,
    cobro_estado: r.cobro_estado || null, monto: r.cobro_monto || t.monto,
    payLink: (r.cobro_id && secret) ? origin + '/animakids/pagos?c=' + encodeURIComponent(await signLink(secret, r.cobro_id)) : null,
  })));

  const nNinos = reservas.reduce((s, r) => s + r.n_alumnos, 0);
  const confirmado = reservas.some((r) => r.cobro_estado);
  const pagados = reservas.filter((r) => r.cobro_estado === 'paid').length;
  const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
  const vencida = !!(t.fecha_limite && hoy > t.fecha_limite);

  return json({
    ok: true, taller: t,
    reservas, nFamilias: reservas.length, nNinos,
    cupo_min: t.cupo_min || null, cupo_max: t.cupo_max || null,
    alcanzaMinimo: t.cupo_min ? nNinos >= t.cupo_min : nNinos > 0,
    confirmado, pagados, vencida,
  });
}

/* Correo "taller confirmado, paga tu cupo" con botón al portal. */
async function sendPagoEvento(env, { nombre, email, taller, monto, payLink }) {
  const BRAND = '#F39200';
  const html = `<!DOCTYPE html><html lang="es"><body style="margin:0;background:#f4f4f2;font-family:'Segoe UI',Arial,sans-serif;color:#2a2a28">
  <div style="max-width:560px;margin:0 auto;padding:28px 16px">
    <div style="background:#fff;border-radius:16px;overflow:hidden;border:1px solid #ececea">
      <div style="background:${BRAND};padding:22px 28px"><h1 style="margin:0;color:#fff;font-size:20px">¡${esc(taller.nombre)} está confirmado! 🎉</h1></div>
      <div style="padding:26px 28px">
        <p style="margin:0 0 14px;font-size:15px;line-height:1.6">Hola ${esc(nombre)}, ¡se hace el taller! Para <b>asegurar el cupo</b>, completa el pago de <b>${clp(monto)}</b>.</p>
        ${taller.fecha_desc ? `<p style="margin:0 0 16px;font-size:14px;color:#555">📅 ${esc(taller.fecha_desc)}${taller.lugar ? ` · 📍 ${esc(taller.lugar)}` : ''}</p>` : ''}
        <div style="text-align:center;margin:22px 0">
          <a href="${esc(payLink)}" style="display:inline-block;background:${BRAND};color:#fff;text-decoration:none;font-weight:700;padding:15px 30px;border-radius:999px">Pagar mi cupo</a>
        </div>
        <p style="margin:0;font-size:13px;color:#8a8a84;line-height:1.6">Si no puedes pagar ahora, guarda este correo: el link queda disponible. Dudas: <a href="mailto:contacto@blackquack.cl" style="color:${BRAND};font-weight:600;text-decoration:none">contacto@blackquack.cl</a></p>
      </div>
    </div>
  </div></body></html>`;
  const text = `¡${taller.nombre} está confirmado! Hola ${nombre}, para asegurar el cupo paga ${clp(monto)} aquí: ${payLink}
${taller.fecha_desc ? taller.fecha_desc + '\n' : ''}Dudas: contacto@blackquack.cl`;
  return sendEmail(env, { to: email, subject: `Confirma tu cupo · ${taller.nombre}`, html, text });
}
