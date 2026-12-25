/* /api/pagos/admin/envio   (header x-admin-secret)

   POST { op:'log', taller, periodo, tipo?, mensaje? }
     → Registra un disparo de recordatorio y guarda el snapshot de avance
       (pagados / total) de ese taller+periodo en ese momento. Devuelve la
       lista actualizada de envíos y la cobranza.

   La trazabilidad permite ver: "disparé el 1º → 5 pagados; el 2º → 60%; …" y
   cuando el periodo queda 100% pagado el panel deshabilita el botón de envío. */

import { json } from '../../../_lib/flow.js';
import { requireAdmin } from '../../../_lib/admin-auth.js';
import { getTaller, periodLabel, PERIODO_RE } from '../../../_lib/pagos.js';

export async function onRequest({ request, env }) {
  if (!env.ORDERS_DB) return json({ error: 'D1 no disponible.' }, 503);
  const denied = requireAdmin(request, env);
  if (denied) return denied;
  const db = env.ORDERS_DB;

  if (request.method !== 'POST') return json({ error: 'Método no permitido.' }, 405);
  let body;
  try { body = await request.json(); } catch { return json({ error: 'JSON inválido.' }, 400); }

  const op = String(body?.op || 'log');
  const tallerId = String(body?.taller || '');
  const periodo = String(body?.periodo || '');
  if (!tallerId || !PERIODO_RE.test(periodo)) return json({ error: 'Faltan taller/periodo válidos.' }, 400);

  const taller = await getTaller(db, tallerId);
  if (!taller) return json({ error: 'Taller no encontrado.' }, 404);

  // fecha (YYYY-MM-DD): el DÍA al que corresponde el envío. Marca/desmarca por día,
  // así se puede enviar/registrar un recordatorio en cualquier día del rango.
  const fechaKey = (typeof body?.fecha === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.fecha)) ? body.fecha : null;
  const eid = fechaKey ? `${tallerId}:${periodo}:${fechaKey}` : `${tallerId}:${periodo}:${Date.now()}`;

  if (op === 'log') {
    const tipo = body?.tipo === 'personal' ? 'personal' : 'grupo';
    const snap = await db.prepare(
      "SELECT COUNT(*) total, SUM(CASE WHEN estado='paid' THEN 1 ELSE 0 END) pagados FROM cobros WHERE taller_id = ? AND periodo = ?"
    ).bind(tallerId, periodo).first();
    const total = snap?.total || 0;
    const pagados = snap?.pagados || 0;
    const now = new Date().toISOString();
    // INSERT OR REPLACE: re-marcar el mismo día actualiza su registro (no duplica).
    await db.prepare(
      'INSERT OR REPLACE INTO envios (id, taller_id, periodo, tipo, mensaje, n_pagados, n_total, enviado_at) VALUES (?,?,?,?,?,?,?,?)'
    ).bind(eid, tallerId, periodo, tipo, body?.mensaje ? String(body.mensaje).slice(0, 2000) : null, pagados, total, now).run();
    return json({ ok: true, periodoLabel: periodLabel(periodo) });
  }

  if (op === 'unlog') {
    if (!fechaKey) return json({ error: 'Falta la fecha a desmarcar.' }, 400);
    await db.prepare('DELETE FROM envios WHERE id = ?').bind(eid).run();
    return json({ ok: true });
  }

  return json({ error: 'Operación no soportada.' }, 400);
}
