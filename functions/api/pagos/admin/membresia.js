/* POST /api/pagos/admin/membresia   (header x-admin-secret)

   { op:'add', taller, apoderados:[id,...] }
        → agrega apoderados (globales) al taller; por defecto con TODOS sus hijos.
   { op:'config', taller, apoderado, descuento_pct?, beca_pct?, beca_desde?, beca_hasta?, alumnoIds? }
        → fija descuento/beca y (opcional) qué hijos asisten; recalcula sus cobros.
   { op:'remove', taller, apoderado }
        → saca al apoderado del taller (conserva lo pagado como historial).

   Tras add/config se corre syncTaller → los cobros quedan al día automáticamente. */

import { json } from '../../../_lib/flow.js';
import { requireAdmin } from '../../../_lib/admin-auth.js';
import {
  getTaller, getApoderado, listAlumnos, setMembership, removeMembership, syncTaller, clampPct, PERIODO_RE,
} from '../../../_lib/pagos.js';

export async function onRequest({ request, env }) {
  if (request.method !== 'POST') return json({ error: 'Método no permitido.' }, 405);
  if (!env.ORDERS_DB) return json({ error: 'D1 no disponible.' }, 503);
  const denied = requireAdmin(request, env);
  if (denied) return denied;
  const db = env.ORDERS_DB;

  let body;
  try { body = await request.json(); } catch { return json({ error: 'JSON inválido.' }, 400); }
  const op = String(body?.op || '');
  const tallerId = String(body?.taller || '').trim();
  const taller = tallerId ? await getTaller(db, tallerId) : null;
  if (!taller) return json({ error: 'Taller no encontrado.' }, 404);

  if (op === 'add') {
    const ids = (Array.isArray(body?.apoderados) ? body.apoderados : []).map(String).filter(Boolean);
    if (!ids.length) return json({ error: 'Selecciona al menos un apoderado.' }, 400);
    let añadidos = 0;
    for (const apId of ids) {
      const ap = await getApoderado(db, apId);
      if (!ap) continue;
      const kids = await listAlumnos(db, apId);          // por defecto, todos sus hijos
      await setMembership(db, { tallerId, apoderadoId: apId, descuento_pct: 0, beca_pct: 0, alumnoIds: kids.map((k) => k.id) });
      añadidos++;
    }
    await syncTaller(db, taller);
    return json({ ok: true, añadidos });
  }

  if (op === 'config') {
    const apId = String(body?.apoderado || '').trim();
    if (!apId || !(await getApoderado(db, apId))) return json({ error: 'Apoderado no encontrado.' }, 404);
    const beca = clampPct(body?.beca_pct);
    if (beca > 0 && !taller.acepta_beca) return json({ error: 'Este taller no acepta becas. Actívalo en la configuración del taller.' }, 400);
    const desde = body?.beca_desde ? String(body.beca_desde).trim() : null;
    const hasta = body?.beca_hasta ? String(body.beca_hasta).trim() : null;
    if (desde && !PERIODO_RE.test(desde)) return json({ error: 'Beca desde inválido (YYYY-MM).' }, 400);
    if (hasta && !PERIODO_RE.test(hasta)) return json({ error: 'Beca hasta inválido (YYYY-MM).' }, 400);
    const alumnoIds = Array.isArray(body?.alumnoIds) ? body.alumnoIds.map(String).filter(Boolean) : undefined;
    await setMembership(db, {
      tallerId, apoderadoId: apId,
      descuento_pct: clampPct(body?.descuento_pct), beca_pct: beca,
      beca_desde: desde, beca_hasta: hasta, alumnoIds,
    });
    await syncTaller(db, taller, { apoderadoId: apId });
    return json({ ok: true });
  }

  if (op === 'pausar' || op === 'reactivar') {
    const apId = String(body?.apoderado || '').trim();
    if (!apId) return json({ error: 'Falta apoderado.' }, 400);
    if (op === 'pausar') {
      await db.prepare("UPDATE cobros SET estado='paused' WHERE taller_id=? AND apoderado_id=? AND estado IN ('pending','overdue')").bind(tallerId, apId).run();
    } else {
      await db.prepare("UPDATE cobros SET estado='pending' WHERE taller_id=? AND apoderado_id=? AND estado='paused'").bind(tallerId, apId).run();
      await syncTaller(db, taller, { apoderadoId: apId }); // recalcula monto/beca de lo reactivado
    }
    return json({ ok: true });
  }

  if (op === 'remove') {
    const apId = String(body?.apoderado || '').trim();
    if (!apId) return json({ error: 'Falta apoderado.' }, 400);
    await removeMembership(db, tallerId, apId);
    return json({ ok: true });
  }

  return json({ error: 'Operación inválida.' }, 400);
}
