/* POST /api/pagos/admin/cobro   (header x-admin-secret)
   { op:'delete', id }      → elimina un cobro (no pagado)
   { op:'pause',  id }      → marca el cobro como 'paused' (no se cobra, sale del total pendiente)
   { op:'unpause', id }     → vuelve a 'pending'

   Un cobro PAGADO no se puede eliminar ni pausar (se protege el historial). */

import { json } from '../../../_lib/flow.js';
import { requireAdmin } from '../../../_lib/admin-auth.js';

export async function onRequest({ request, env }) {
  if (request.method !== 'POST') return json({ error: 'Método no permitido.' }, 405);
  if (!env.ORDERS_DB) return json({ error: 'D1 no disponible.' }, 503);
  const denied = requireAdmin(request, env);
  if (denied) return denied;

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'JSON inválido.' }, 400);
  }
  const op = String(body?.op || '');
  const id = String(body?.id || '');
  if (!id) return json({ error: 'Falta id.' }, 400);

  const c = await env.ORDERS_DB.prepare('SELECT estado FROM cobros WHERE id = ?').bind(id).first();
  if (!c) return json({ error: 'Cobro no encontrado.' }, 404);
  if (c.estado === 'paid') return json({ error: 'No se puede modificar un cobro ya pagado.' }, 409);

  if (op === 'delete') {
    await env.ORDERS_DB.prepare('DELETE FROM cobros WHERE id = ?').bind(id).run();
    return json({ ok: true });
  }
  if (op === 'pause') {
    await env.ORDERS_DB.prepare("UPDATE cobros SET estado = 'paused' WHERE id = ? AND estado != 'paid'").bind(id).run();
    return json({ ok: true });
  }
  if (op === 'unpause') {
    await env.ORDERS_DB.prepare("UPDATE cobros SET estado = 'pending' WHERE id = ? AND estado = 'paused'").bind(id).run();
    return json({ ok: true });
  }
  return json({ error: 'Operación inválida.' }, 400);
}
