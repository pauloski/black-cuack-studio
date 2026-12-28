/* POST /api/pagos/lookup — { rut }
   Portal por RUT: el apoderado ingresa su RUT y ve sus mensualidades pendientes
   (y un historial corto de pagadas). Público, pero exige un RUT con dígito
   verificador válido (mód. 11) para evitar sondeos al azar. */

import { json } from '../../_lib/flow.js';
import { lookupByRut, isValidRut, formatRut, periodLabel, periodRange, currentPeriodo } from '../../_lib/pagos.js';

export async function onRequest({ request, env }) {
  if (request.method !== 'POST') return json({ error: 'Método no permitido.' }, 405);
  if (!env.ORDERS_DB) return json({ error: 'No disponible.' }, 503);

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'JSON inválido.' }, 400);
  }

  const rut = String(body?.rut || '');
  if (!isValidRut(rut)) return json({ error: 'RUT inválido. Revisa el dígito verificador.' }, 400);

  const found = await lookupByRut(env.ORDERS_DB, rut);
  // Respuesta neutra si no existe: no confirmamos ni negamos más de lo necesario.
  if (!found) return json({ ok: true, encontrado: false });

  const ym = currentPeriodo();
  // Qué meses se muestran: atrasados + mes actual, y SOLO el mes siguiente durante los
  // últimos ~5 días del mes (ventana de "pago anticipado"). Nunca meses más lejanos,
  // para no inducir a pagar el año completo (si el niño se retira = devoluciones).
  const dd = Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago', day: '2-digit' }).format(new Date()));
  const [yy, mm] = ym.split('-').map(Number);
  const dimMes = new Date(Date.UTC(yy, mm, 0)).getUTCDate();          // días del mes actual
  const cercaFin = (dimMes - dd) <= 5;                                 // últimos 5 días
  const nd = new Date(Date.UTC(yy, mm, 1));                            // mes siguiente
  const nextYM = nd.getUTCFullYear() + '-' + String(nd.getUTCMonth() + 1).padStart(2, '0');
  const visible = (per) => per <= ym || (cercaFin && per === nextYM);
  const pendientes = found.cobros
    .filter((c) => (c.estado === 'pending' || c.estado === 'overdue') && visible(c.periodo))
    .map((c) => {
      const rango = (c.mes_inicio && c.mes_fin) ? periodRange(c.mes_inicio, c.mes_fin) : [];
      const idx = rango.indexOf(c.periodo);
      return {
        id: c.id, periodo: c.periodo, periodoLabel: periodLabel(c.periodo),
        alumnos: c.alumnos, nAlumnos: c.n_alumnos, monto: c.monto, estado: c.estado,
        taller: c.taller_nombre || null,
        cuotaN: idx >= 0 ? idx + 1 : null, cuotaTotal: rango.length || null,
        atrasado: c.periodo < ym, // mes anterior al actual aún sin pagar
      };
    });
  const pagados = found.cobros
    .filter((c) => c.estado === 'paid')
    .slice(0, 6)
    .map((c) => ({ periodo: c.periodo, periodoLabel: periodLabel(c.periodo), monto: c.monto, paidAt: c.paid_at }));

  return new Response(
    JSON.stringify({
      ok: true,
      encontrado: true,
      apoderado: found.nombre,
      email: found.email || null,
      rut: formatRut(found.rut),
      pendientes,
      pagados,
    }),
    { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } }
  );
}
