/* GET /api/pagos/evento?taller=<id>
   Info pública de un taller tipo "evento" (pago único) + cupos disponibles.
   No revela datos de apoderados. La usa la landing para pintar precio/fechas/cupos. */

import { json } from '../../_lib/flow.js';
import { eventoSnapshot } from '../../_lib/pagos.js';

export async function onRequest({ request, env }) {
  if (request.method !== 'GET') return json({ error: 'Método no permitido.' }, 405);
  if (!env.ORDERS_DB) return json({ error: 'No disponible.' }, 503);

  const id = new URL(request.url).searchParams.get('taller') || '';
  const snap = await eventoSnapshot(env.ORDERS_DB, id);
  if (!snap) return json({ error: 'Taller no encontrado.' }, 404);

  return json({ ok: true, ...snap });
}
