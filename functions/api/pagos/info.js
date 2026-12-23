/* GET /api/pagos/info?c=<token>
   Datos públicos de un cobro para la página de pago del apoderado. El `c` es el
   link firmado (HMAC): sin firma válida no se revela nada. No requiere admin. */

import { json } from '../../_lib/flow.js';
import { verifyLink, getCobroJoin, periodLabel, pagoAlerta, vencimientoISO } from '../../_lib/pagos.js';

export async function onRequest({ request, env }) {
  if (request.method !== 'GET') return json({ error: 'Método no permitido.' }, 405);
  if (!env.ORDERS_DB || !env.PAGOS_LINK_SECRET) return json({ error: 'No disponible.' }, 503);

  const token = new URL(request.url).searchParams.get('c') || '';
  const cobroId = await verifyLink(env.PAGOS_LINK_SECRET, token);
  if (!cobroId) return json({ error: 'Link inválido.' }, 400);

  const c = await getCobroJoin(env.ORDERS_DB, cobroId);
  if (!c) return json({ error: 'Cobro no encontrado.' }, 404);

  // Meses ANTERIORES pendientes (mismo apoderado+taller): para avisar que hay que
  // pagar en orden y no saltarse el que corresponde.
  const antes = await env.ORDERS_DB
    .prepare("SELECT COUNT(*) n, MIN(periodo) primero FROM cobros WHERE apoderado_id=? AND taller_id=? AND estado IN ('pending','overdue') AND periodo < ?")
    .bind(c.apoderado_id, c.taller_id, c.periodo)
    .first();
  const pendientesAntes = antes?.n || 0;

  return new Response(
    JSON.stringify({
      ok: true,
      apoderado: c.apoderado_nombre,
      taller: c.taller_nombre || 'Taller',
      periodo: c.periodo,
      periodoLabel: periodLabel(c.periodo),
      alumnos: c.alumnos,
      nAlumnos: c.n_alumnos,
      monto: c.monto,
      estado: c.estado,
      paidAt: c.paid_at || null,
      vencimiento: vencimientoISO(c.periodo, c.dia_vencimiento),
      alerta: pagoAlerta(c.periodo, c.dia_vencimiento, c.estado),
      pendientesAntes,
      primerPendiente: antes?.primero ? periodLabel(antes.primero) : null,
    }),
    { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } }
  );
}
