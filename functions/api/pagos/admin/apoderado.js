/* /api/pagos/admin/apoderado   (header x-admin-secret)

   GET  ?id=<apoderadoId>   → apoderado GLOBAL: datos, hijos, y su historial de
                              cobros AGRUPADO POR TALLER (incluye talleres de los
                              que ya salió pero donde pagó → se ve el cambio).
   POST { op:'save', nombre, email, telefono?, rut?, alumnos:[{nombre,curso?}], talleres?:[id,...] }
   POST { op:'pause'|'activate', id }
   POST { op:'delete', id }   → borra apoderado + hijos + membresías + cobros */

import { json } from '../../../_lib/flow.js';
import { requireAdmin } from '../../../_lib/admin-auth.js';
import {
  upsertApoderado, isValidRut, getApoderado, listAlumnos, setMembership, syncTaller, getTaller,
  periodLabel, signLink, pagoAlerta, vencimientoISO,
} from '../../../_lib/pagos.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export async function onRequest({ request, env }) {
  if (!env.ORDERS_DB) return json({ error: 'D1 no disponible.' }, 503);
  const denied = requireAdmin(request, env);
  if (denied) return denied;
  const db = env.ORDERS_DB;

  if (request.method === 'GET') {
    const id = new URL(request.url).searchParams.get('id') || '';
    if (!id) return json({ error: 'Falta id.' }, 400);
    const ap = await getApoderado(db, id);
    if (!ap) return json({ error: 'No encontrado.' }, 404);
    const origin = new URL(request.url).origin;

    const alumnos = await listAlumnos(db, id);

    // Membresías activas (descuento/beca/hijos por taller).
    const mems = (await db.prepare(
      `SELECT m.taller_id, m.descuento_pct, m.beca_pct, m.beca_desde, m.beca_hasta,
         (SELECT GROUP_CONCAT(al.nombre, ', ') FROM membresia_alumnos ma JOIN alumnos al ON al.id=ma.alumno_id AND al.activo=1 WHERE ma.membresia_id=m.id) alumnos,
         (SELECT GROUP_CONCAT(ma.alumno_id, ',') FROM membresia_alumnos ma WHERE ma.membresia_id=m.id) alumno_ids
       FROM membresias m WHERE m.apoderado_id = ? AND m.activo = 1`
    ).bind(id).all()).results || [];
    const memByTaller = {};
    for (const m of mems) memByTaller[m.taller_id] = m;

    // Todos los cobros, con nombre y vencimiento del taller.
    const cobros = (await db.prepare(
      `SELECT c.id, c.taller_id, c.periodo, c.n_alumnos, c.alumnos, c.monto, c.estado, c.paid_at, c.flow_order,
              t.nombre taller_nombre, t.dia_vencimiento, t.acepta_beca, t.mes_inicio, t.mes_fin
       FROM cobros c LEFT JOIN talleres t ON t.id = c.taller_id
       WHERE c.apoderado_id = ? ORDER BY c.periodo ASC`
    ).bind(id).all()).results || [];

    // Agrupar por taller.
    const groups = {};
    for (const c of cobros) {
      const g = (groups[c.taller_id] = groups[c.taller_id] || {
        taller_id: c.taller_id, taller_nombre: c.taller_nombre || c.taller_id,
        taller: { id: c.taller_id, nombre: c.taller_nombre || c.taller_id, acepta_beca: c.acepta_beca, mes_inicio: c.mes_inicio, mes_fin: c.mes_fin },
        inscrito: !!memByTaller[c.taller_id],
        membresia: memByTaller[c.taller_id] || null,
        cobros: [], pagado: 0, pendiente: 0,
      });
      const dia = c.dia_vencimiento || 5;
      if (c.estado === 'paid') g.pagado += Number(c.monto);
      else if (c.estado === 'pending' || c.estado === 'overdue') g.pendiente += Number(c.monto);
      g.cobros.push({
        id: c.id, periodo: c.periodo, periodoLabel: periodLabel(c.periodo),
        n_alumnos: c.n_alumnos, alumnos: c.alumnos, monto: c.monto, estado: c.estado,
        paid_at: c.paid_at, flow_order: c.flow_order,
        vencimiento: vencimientoISO(c.periodo, dia), alerta: pagoAlerta(c.periodo, dia, c.estado),
        payLink: env.PAGOS_LINK_SECRET ? origin + '/animakids/pagos?c=' + encodeURIComponent(await signLink(env.PAGOS_LINK_SECRET, c.id)) : null,
      });
    }
    // payLink se resolvió con await dentro del map? No: lo hicimos síncrono arriba con await individual.
    const grupos = Object.values(groups);

    const pagado = cobros.filter((c) => c.estado === 'paid').reduce((s, c) => s + Number(c.monto), 0);
    const pendiente = cobros.filter((c) => c.estado === 'pending' || c.estado === 'overdue').reduce((s, c) => s + Number(c.monto), 0);
    return json({ ok: true, apoderado: ap, alumnos, grupos, resumen: { pagado, pendiente } });
  }

  if (request.method !== 'POST') return json({ error: 'Método no permitido.' }, 405);

  let body;
  try { body = await request.json(); } catch { return json({ error: 'JSON inválido.' }, 400); }
  const op = String(body?.op || 'save');

  if (op === 'pause' || op === 'activate') {
    const id = String(body?.id || '');
    if (!id) return json({ error: 'Falta id.' }, 400);
    await db.prepare('UPDATE apoderados SET activo = ?, updated_at = ? WHERE id = ?').bind(op === 'pause' ? 0 : 1, new Date().toISOString(), id).run();
    return json({ ok: true });
  }
  if (op === 'delete') {
    const id = String(body?.id || '');
    if (!id) return json({ error: 'Falta id.' }, 400);
    // Verificaciones: no se elimina si tiene pagos históricos o está inscrito en algún taller.
    const pagos = await db.prepare("SELECT COUNT(*) n FROM cobros WHERE apoderado_id = ? AND estado = 'paid'").bind(id).first();
    if (pagos?.n > 0) return json({ error: 'No se puede eliminar: tiene pagos registrados. Su historial debe conservarse.' }, 409);
    const mem = await db.prepare('SELECT COUNT(*) n FROM membresias WHERE apoderado_id = ? AND activo = 1').bind(id).first();
    if (mem?.n > 0) return json({ error: 'No se puede eliminar: está inscrito en un taller. Quítalo de sus talleres primero.' }, 409);
    await db.batch([
      db.prepare('DELETE FROM membresia_alumnos WHERE membresia_id IN (SELECT id FROM membresias WHERE apoderado_id = ?)').bind(id),
      db.prepare('DELETE FROM membresias WHERE apoderado_id = ?').bind(id),
      db.prepare('DELETE FROM cobros WHERE apoderado_id = ?').bind(id),
      db.prepare('DELETE FROM alumnos WHERE apoderado_id = ?').bind(id),
      db.prepare('DELETE FROM apoderados WHERE id = ?').bind(id),
    ]);
    return json({ ok: true });
  }

  // save (crear / editar apoderado global)
  const nombre = String(body?.nombre || '').trim();
  const email = String(body?.email || '').trim().toLowerCase();
  if (!nombre) return json({ error: 'Falta el nombre del apoderado.' }, 400);
  if (!EMAIL_RE.test(email)) return json({ error: 'Email inválido.' }, 400);
  const alumnos = (Array.isArray(body?.alumnos) ? body.alumnos : [])
    .map((a) => ({ nombre: String(a?.nombre || '').trim(), curso: a?.curso ? String(a.curso).trim() : null }))
    .filter((a) => a.nombre);
  if (!alumnos.length) return json({ error: 'Agrega al menos un niño/a.' }, 400);
  const rut = body?.rut ? String(body.rut).trim() : '';
  if (rut && !isValidRut(rut)) return json({ error: 'RUT inválido. Revisa el dígito verificador.' }, 400);

  try {
    const r = await upsertApoderado(db, {
      nombre, email,
      telefono: body?.telefono ? String(body.telefono).replace(/[^\d]/g, '') : null,
      rut: rut || null, activo: body?.activo === false ? 0 : 1, alumnos,
    });
    // Talleres marcados (modal de alta): crea/asegura membresía con todos los hijos.
    const talleres = (Array.isArray(body?.talleres) ? body.talleres : []).map(String).filter(Boolean);
    const kids = await listAlumnos(db, r.id);
    for (const tId of talleres) {
      const t = await getTaller(db, tId);
      if (!t) continue;
      await setMembership(db, { tallerId: tId, apoderadoId: r.id, alumnoIds: kids.map((k) => k.id) });
      await syncTaller(db, t, { apoderadoId: r.id });
    }
    // Re-sincroniza las membresías existentes (p.ej. si cambió el set de hijos).
    const existing = (await db.prepare('SELECT taller_id FROM membresias WHERE apoderado_id = ? AND activo = 1').bind(r.id).all()).results || [];
    for (const m of existing) {
      if (talleres.includes(m.taller_id)) continue;
      const t = await getTaller(db, m.taller_id);
      if (t) await syncTaller(db, t, { apoderadoId: r.id });
    }
    return json({ ok: true, id: r.id });
  } catch (e) {
    console.error('[pagos/admin/apoderado]', e.message);
    return json({ error: 'No se pudo guardar.' }, 500);
  }
}
