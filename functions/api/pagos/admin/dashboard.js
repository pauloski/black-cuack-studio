/* GET /api/pagos/admin/dashboard[?taller=<id>][&periodo=YYYY-MM]
   Header  x-admin-secret: <secreto>

   Devuelve:
   - global: resumen de TODOS los talleres (para las cards del Resumen)
   - taller seleccionado + sus KPIs, resumen por mes y filas del mes (con alerta de
     vencimiento en 3 niveles y link personal firmado). */

import { json } from '../../../_lib/flow.js';
import { requireAdmin } from '../../../_lib/admin-auth.js';
import { signLink, periodLabel, listTalleres, currentPeriodo, pagoAlerta, vencimientoISO } from '../../../_lib/pagos.js';

export async function onRequest({ request, env }) {
  if (request.method !== 'GET') return json({ error: 'Método no permitido.' }, 405);
  if (!env.ORDERS_DB) return json({ error: 'D1 no disponible.' }, 503);
  if (!env.PAGOS_LINK_SECRET) return json({ error: 'Falta PAGOS_LINK_SECRET.' }, 503);
  const denied = requireAdmin(request, env);
  if (denied) return denied;

  const db = env.ORDERS_DB;
  const origin = new URL(request.url).origin;
  const url = new URL(request.url);
  const ym = currentPeriodo();

  // ---- Resumen global (todas las cards) ----
  const [tCount, aCount, gKpi, mesKpi] = await Promise.all([
    db.prepare('SELECT COUNT(*) AS n, SUM(CASE WHEN activo = 1 THEN 1 ELSE 0 END) AS activos FROM talleres').first(),
    db.prepare('SELECT COUNT(*) AS alumnos FROM alumnos WHERE activo = 1').first(),
    db.prepare(`SELECT COALESCE(SUM(CASE WHEN estado='paid' THEN monto ELSE 0 END),0) AS acumulado,
                       COALESCE(SUM(CASE WHEN estado IN ('pending','overdue') THEN monto ELSE 0 END),0) AS pendiente
                FROM cobros`).first(),
    db.prepare("SELECT COALESCE(SUM(monto),0) AS recaudado FROM cobros WHERE estado='paid' AND substr(paid_at,1,7)=?").bind(ym).first(),
  ]);
  const global = {
    talleres: tCount?.n || 0,
    talleresActivos: tCount?.activos || 0,
    tallereistas: aCount?.alumnos || 0,
    acumulado: gKpi?.acumulado || 0,
    pendiente: gKpi?.pendiente || 0,
    recaudadoMes: mesKpi?.recaudado || 0,
    mesLabel: periodLabel(ym),
  };

  const talleres = await listTalleres(db);
  if (!talleres.length) return json({ ok: true, global, talleres: [], taller: null });

  const taller = talleres.find((t) => t.id === url.searchParams.get('taller')) || talleres[0];
  const diaVenc = taller.dia_vencimiento;

  const kpi = await db
    .prepare(
      `SELECT COUNT(*) AS n,
         COALESCE(SUM(CASE WHEN estado = 'paid' THEN monto ELSE 0 END), 0) AS acumulado,
         COALESCE(SUM(CASE WHEN estado IN ('pending','overdue') THEN monto ELSE 0 END), 0) AS pendiente
       FROM cobros WHERE taller_id = ?`
    )
    .bind(taller.id)
    .first();

  const porPeriodo = await db
    .prepare(
      `SELECT periodo, COUNT(*) AS n,
         SUM(CASE WHEN estado = 'paid' THEN 1 ELSE 0 END) AS pagados,
         COALESCE(SUM(CASE WHEN estado IN ('pending','overdue') THEN monto ELSE 0 END), 0) AS pendiente
       FROM cobros WHERE taller_id = ? GROUP BY periodo ORDER BY periodo DESC`
    )
    .bind(taller.id)
    .all();
  const periodos = (porPeriodo.results || []).map((p) => ({ ...p, periodoLabel: periodLabel(p.periodo) }));

  const reqPeriodo = url.searchParams.get('periodo') || '';
  const periodo = reqPeriodo || (periodos[0] ? periodos[0].periodo : '');

  let rows = [];
  if (periodo) {
    const res = await db
      .prepare(
        `SELECT c.id, c.periodo, c.n_alumnos, c.alumnos, c.monto, c.estado, c.paid_at,
                a.nombre AS apoderado, a.email, a.telefono
         FROM cobros c JOIN apoderados a ON a.id = c.apoderado_id
         WHERE c.taller_id = ? AND c.periodo = ?
         ORDER BY (c.estado = 'paid'), a.nombre`
      )
      .bind(taller.id, periodo)
      .all();
    rows = await Promise.all(
      (res.results || []).map(async (r) => ({
        ...r,
        alerta: pagoAlerta(r.periodo, diaVenc, r.estado),
        vencimiento: vencimientoISO(r.periodo, diaVenc),
        payLink: origin + '/animakids/pagos?c=' + encodeURIComponent(await signLink(env.PAGOS_LINK_SECRET, r.id)),
      }))
    );
  }

  return json({
    ok: true,
    global,
    talleres: talleres.map((t) => ({ id: t.id, nombre: t.nombre })),
    taller,
    kpis: { acumulado: kpi?.acumulado || 0, pendiente: kpi?.pendiente || 0, n: kpi?.n || 0 },
    periodos,
    periodo,
    rows,
  });
}
