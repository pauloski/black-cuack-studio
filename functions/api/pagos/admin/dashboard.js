/* GET /api/pagos/admin/dashboard   (header x-admin-secret)
   Resumen GLOBAL: cards de todos los talleres + lista de talleres con stats rápidas.
   El detalle de cada taller vive en /api/pagos/admin/taller?id=... */

import { json } from '../../../_lib/flow.js';
import { requireAdmin } from '../../../_lib/admin-auth.js';
import { listTalleres, periodLabel, periodRange, currentPeriodo } from '../../../_lib/pagos.js';

export async function onRequest({ request, env }) {
  if (request.method !== 'GET') return json({ error: 'Método no permitido.' }, 405);
  if (!env.ORDERS_DB) return json({ error: 'D1 no disponible.' }, 503);
  const denied = requireAdmin(request, env);
  if (denied) return denied;
  const db = env.ORDERS_DB;
  const ym = currentPeriodo();

  const [tCount, aCount, apCount, gKpi, mesKpi, mesPend] = await Promise.all([
    db.prepare('SELECT COUNT(*) n, SUM(CASE WHEN activo=1 THEN 1 ELSE 0 END) activos FROM talleres').first(),
    db.prepare('SELECT COUNT(*) alumnos FROM alumnos WHERE activo=1').first(),
    db.prepare('SELECT COUNT(*) apoderados FROM apoderados WHERE activo=1').first(),
    db.prepare("SELECT COALESCE(SUM(CASE WHEN estado='paid' THEN monto ELSE 0 END),0) acumulado, COALESCE(SUM(CASE WHEN estado IN ('pending','overdue') THEN monto ELSE 0 END),0) pendiente FROM cobros").first(),
    db.prepare("SELECT COALESCE(SUM(monto),0) recaudado FROM cobros WHERE estado='paid' AND substr(paid_at,1,7)=?").bind(ym).first(),
    db.prepare("SELECT COALESCE(SUM(monto),0) pendiente FROM cobros WHERE estado IN ('pending','overdue') AND periodo=?").bind(ym).first(),
  ]);

  const global = {
    talleres: tCount?.n || 0,
    talleresActivos: tCount?.activos || 0,
    tallereistas: aCount?.alumnos || 0,
    apoderados: apCount?.apoderados || 0,
    acumulado: gKpi?.acumulado || 0,
    pendiente: gKpi?.pendiente || 0,
    proyeccion: (gKpi?.acumulado || 0) + (gKpi?.pendiente || 0),   // total contratado (pagado + por cobrar)
    recaudadoMes: mesKpi?.recaudado || 0,
    pendienteMes: mesPend?.pendiente || 0,
    mesLabel: periodLabel(ym),
  };

  const talleres = await listTalleres(db);
  const out = [];
  for (const t of talleres) {
    const k = await db.prepare(
      "SELECT COALESCE(SUM(CASE WHEN estado='paid' THEN monto ELSE 0 END),0) pagado, COALESCE(SUM(CASE WHEN estado IN ('pending','overdue') THEN monto ELSE 0 END),0) pendiente FROM cobros WHERE taller_id=?"
    ).bind(t.id).first();
    const m = await db.prepare('SELECT COUNT(*) n FROM membresias WHERE taller_id=? AND activo=1').bind(t.id).first();
    out.push({ id: t.id, nombre: t.nombre, activo: t.activo, mes_inicio: t.mes_inicio, mes_fin: t.mes_fin, meses: periodRange(t.mes_inicio, t.mes_fin).length, nApoderados: m?.n || 0, pagado: k?.pagado || 0, pendiente: k?.pendiente || 0 });
  }

  return json({ ok: true, global, talleres: out });
}
