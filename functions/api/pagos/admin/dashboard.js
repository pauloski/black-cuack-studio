/* GET /api/pagos/admin/dashboard[?periodo=YYYY-MM]
   Header  x-admin-secret: <secreto>

   Monitoreo INTERNO de cobros. Devuelve:
   - kpis globales (acumulado pagado, pendiente, nº cobros)
   - resumen por periodo (para el selector de mes)
   - filas del periodo pedido (o el último) con el link público de pago ya firmado
     y el teléfono, para que el dashboard arme el botón de WhatsApp (wa.me). */

import { json } from '../../../_lib/flow.js';
import { requireAdmin } from '../../../_lib/admin-auth.js';
import { signLink, periodLabel } from '../../../_lib/pagos.js';

export async function onRequest({ request, env }) {
  if (request.method !== 'GET') return json({ error: 'Método no permitido.' }, 405);
  if (!env.ORDERS_DB) return json({ error: 'D1 no disponible.' }, 503);
  if (!env.PAGOS_LINK_SECRET) return json({ error: 'Falta PAGOS_LINK_SECRET.' }, 503);

  const denied = requireAdmin(request, env);
  if (denied) return denied;

  const db = env.ORDERS_DB;
  const origin = new URL(request.url).origin;

  // KPIs globales (todos los periodos).
  const kpi = await db
    .prepare(
      `SELECT
         COUNT(*) AS n,
         COALESCE(SUM(CASE WHEN estado = 'paid' THEN monto ELSE 0 END), 0) AS acumulado,
         COALESCE(SUM(CASE WHEN estado != 'paid' THEN monto ELSE 0 END), 0) AS pendiente
       FROM cobros`
    )
    .first();

  // Resumen por periodo (para el selector y la vista histórica).
  const porPeriodo = await db
    .prepare(
      `SELECT periodo,
         COUNT(*) AS n,
         COALESCE(SUM(monto), 0) AS total,
         COALESCE(SUM(CASE WHEN estado = 'paid' THEN monto ELSE 0 END), 0) AS pagado,
         COALESCE(SUM(CASE WHEN estado != 'paid' THEN monto ELSE 0 END), 0) AS pendiente,
         SUM(CASE WHEN estado = 'paid' THEN 1 ELSE 0 END) AS pagados,
         SUM(CASE WHEN estado != 'paid' THEN 1 ELSE 0 END) AS impagos
       FROM cobros GROUP BY periodo ORDER BY periodo DESC`
    )
    .all();

  const periodos = (porPeriodo.results || []).map((p) => ({ ...p, periodoLabel: periodLabel(p.periodo) }));

  // Periodo a listar: el pedido, o el más reciente que exista.
  const reqPeriodo = new URL(request.url).searchParams.get('periodo') || '';
  const periodo = reqPeriodo || (periodos[0] ? periodos[0].periodo : '');

  let rows = [];
  if (periodo) {
    const res = await db
      .prepare(
        `SELECT c.id, c.periodo, c.n_alumnos, c.alumnos, c.monto, c.estado, c.paid_at, c.reminder_sent_at,
                a.nombre AS apoderado, a.email, a.telefono
         FROM cobros c JOIN apoderados a ON a.id = c.apoderado_id
         WHERE c.periodo = ?
         ORDER BY (c.estado = 'paid'), a.nombre`
      )
      .bind(periodo)
      .all();

    rows = await Promise.all(
      (res.results || []).map(async (r) => {
        const link = origin + '/animakids/pagos?c=' + encodeURIComponent(await signLink(env.PAGOS_LINK_SECRET, r.id));
        return { ...r, payLink: link };
      })
    );
  }

  return json({
    ok: true,
    kpis: { acumulado: kpi?.acumulado || 0, pendiente: kpi?.pendiente || 0, n: kpi?.n || 0 },
    periodos,
    periodo,
    periodoLabel: periodo ? periodLabel(periodo) : '',
    rows,
  });
}
