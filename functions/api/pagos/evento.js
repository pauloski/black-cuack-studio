/* GET /api/pagos/evento?taller=<id>
   Info pública de un taller tipo "evento" (pago único) + cupos disponibles.
   No revela datos de apoderados. La usa la landing para pintar precio/fechas/cupos. */

import { json } from '../../_lib/flow.js';
import { getTaller, cuposEvento } from '../../_lib/pagos.js';

export async function onRequest({ request, env }) {
  if (request.method !== 'GET') return json({ error: 'Método no permitido.' }, 405);
  if (!env.ORDERS_DB) return json({ error: 'No disponible.' }, 503);

  const id = new URL(request.url).searchParams.get('taller') || '';
  const t = await getTaller(env.ORDERS_DB, id);
  if (!t || t.tipo !== 'evento' || t.activo !== 1) return json({ error: 'Taller no encontrado.' }, 404);

  const usados = await cuposEvento(env.ORDERS_DB, t.id);
  const max = t.cupo_max || null;
  const libres = max ? Math.max(0, max - usados) : null;
  const lleno = max ? usados >= max : false;

  return json({
    ok: true,
    taller: {
      id: t.id, nombre: t.nombre, fecha_desc: t.fecha_desc, lugar: t.lugar,
      descripcion: t.descripcion, monto: t.monto, cupo_min: t.cupo_min, cupo_max: max,
    },
    cuposUsados: usados, cuposLibres: libres, lleno,
    abierta: t.inscripcion_abierta === 1 && !lleno,
  });
}
