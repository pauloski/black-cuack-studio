/* /api/pagos/admin/apoderado   (header x-admin-secret)

   GET  ?id=<apoderadoId>                 → detalle + alumnos + historial de cobros
   POST { op:'save', taller, nombre, email, telefono?, rut?, alumnos:[{nombre,curso?}] }
   POST { op:'pause'|'activate', id }     → pausar/reactivar (no se le generan cobros nuevos)
   POST { op:'delete', id }               → eliminar apoderado + alumnos + sus cobros

   'save' es idempotente por taller+email; en la Fase 2 el importador de la Sheet
   reutiliza upsertApoderado(). */

import { json } from '../../../_lib/flow.js';
import { requireAdmin } from '../../../_lib/admin-auth.js';
import { upsertApoderado, isValidRut, getTaller, periodLabel, signLink, pagoAlerta, vencimientoISO } from '../../../_lib/pagos.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export async function onRequest({ request, env }) {
  if (!env.ORDERS_DB) return json({ error: 'D1 no disponible.' }, 503);
  const denied = requireAdmin(request, env);
  if (denied) return denied;
  const db = env.ORDERS_DB;

  // ---- Detalle de un apoderado ----
  if (request.method === 'GET') {
    const id = new URL(request.url).searchParams.get('id') || '';
    if (!id) return json({ error: 'Falta id.' }, 400);
    const ap = await db.prepare('SELECT * FROM apoderados WHERE id = ?').bind(id).first();
    if (!ap) return json({ error: 'No encontrado.' }, 404);
    const taller = await getTaller(db, ap.taller_id);
    const diaVenc = taller ? taller.dia_vencimiento : 5;
    const alumnos = (await db.prepare('SELECT nombre, curso, activo FROM alumnos WHERE apoderado_id = ?').bind(id).all()).results || [];
    const cobros = (await db.prepare('SELECT id, periodo, n_alumnos, alumnos, monto, estado, paid_at, flow_order, flow_token FROM cobros WHERE apoderado_id = ? ORDER BY periodo DESC').bind(id).all()).results || [];
    const origin = new URL(request.url).origin;
    const rows = await Promise.all(
      cobros.map(async (c) => ({
        id: c.id, periodo: c.periodo, periodoLabel: periodLabel(c.periodo),
        n_alumnos: c.n_alumnos, alumnos: c.alumnos, monto: c.monto, estado: c.estado,
        paid_at: c.paid_at, flow_order: c.flow_order,
        vencimiento: vencimientoISO(c.periodo, diaVenc),
        alerta: pagoAlerta(c.periodo, diaVenc, c.estado),
        payLink: env.PAGOS_LINK_SECRET ? origin + '/animakids/pagos?c=' + encodeURIComponent(await signLink(env.PAGOS_LINK_SECRET, c.id)) : null,
      }))
    );
    const pagado = cobros.filter((c) => c.estado === 'paid').reduce((s, c) => s + Number(c.monto), 0);
    const pendiente = cobros.filter((c) => c.estado === 'pending' || c.estado === 'overdue').reduce((s, c) => s + Number(c.monto), 0);
    return json({ ok: true, apoderado: ap, taller: taller ? { id: taller.id, nombre: taller.nombre, dia_vencimiento: diaVenc } : null, alumnos, cobros: rows, resumen: { pagado, pendiente } });
  }

  if (request.method !== 'POST') return json({ error: 'Método no permitido.' }, 405);

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'JSON inválido.' }, 400);
  }
  const op = String(body?.op || 'save');

  // ---- Pausar / reactivar / eliminar ----
  if (op === 'pause' || op === 'activate') {
    const id = String(body?.id || '');
    if (!id) return json({ error: 'Falta id.' }, 400);
    await db.prepare('UPDATE apoderados SET activo = ?, updated_at = ? WHERE id = ?').bind(op === 'pause' ? 0 : 1, new Date().toISOString(), id).run();
    return json({ ok: true });
  }
  if (op === 'delete') {
    const id = String(body?.id || '');
    if (!id) return json({ error: 'Falta id.' }, 400);
    await db.batch([
      db.prepare('DELETE FROM cobros WHERE apoderado_id = ?').bind(id),
      db.prepare('DELETE FROM alumnos WHERE apoderado_id = ?').bind(id),
      db.prepare('DELETE FROM apoderados WHERE id = ?').bind(id),
    ]);
    return json({ ok: true });
  }

  // ---- Alta / actualización ----
  const tallerId = String(body?.taller || '').trim();
  if (!tallerId) return json({ error: 'Falta el taller.' }, 400);
  if (!(await getTaller(db, tallerId))) return json({ error: 'Taller no encontrado.' }, 404);

  const nombre = String(body?.nombre || '').trim();
  const email = String(body?.email || '').trim().toLowerCase();
  if (!nombre) return json({ error: 'Falta el nombre del apoderado.' }, 400);
  if (!EMAIL_RE.test(email)) return json({ error: 'Email inválido.' }, 400);

  const alumnos = (Array.isArray(body?.alumnos) ? body.alumnos : [])
    .map((a) => ({ nombre: String(a?.nombre || '').trim(), curso: a?.curso ? String(a.curso).trim() : null }))
    .filter((a) => a.nombre);
  if (!alumnos.length) return json({ error: 'Agrega al menos un alumno/a.' }, 400);

  const rut = body?.rut ? String(body.rut).trim() : '';
  if (rut && !isValidRut(rut)) return json({ error: 'RUT inválido. Revisa el dígito verificador.' }, 400);

  try {
    const r = await upsertApoderado(db, {
      taller_id: tallerId,
      nombre,
      email,
      telefono: body?.telefono ? String(body.telefono).replace(/[^\d]/g, '') : null,
      rut: rut || null,
      activo: body?.activo === false ? 0 : 1,
      alumnos,
    });
    return json({ ok: true, id: r.id, alumnos: alumnos.length });
  } catch (e) {
    console.error('[pagos/admin/apoderado]', e.message);
    return json({ error: 'No se pudo guardar.' }, 500);
  }
}
