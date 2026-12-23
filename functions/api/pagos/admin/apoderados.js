/* GET /api/pagos/admin/apoderados?taller=<id>   (header x-admin-secret)
   Listado de apoderados de un taller con su resumen de pagos (pagado / pendiente),
   teléfono y link personal firmado para compartir. */

import { json } from '../../../_lib/flow.js';
import { requireAdmin } from '../../../_lib/admin-auth.js';
import { formatRut } from '../../../_lib/pagos.js';

export async function onRequest({ request, env }) {
  if (request.method !== 'GET') return json({ error: 'Método no permitido.' }, 405);
  if (!env.ORDERS_DB) return json({ error: 'D1 no disponible.' }, 503);
  const denied = requireAdmin(request, env);
  if (denied) return denied;

  const tallerId = new URL(request.url).searchParams.get('taller') || '';
  if (!tallerId) return json({ error: 'Falta el taller.' }, 400);

  const { results } = await env.ORDERS_DB
    .prepare(
      `SELECT a.id, a.nombre, a.email, a.telefono, a.rut, a.activo,
         (SELECT COUNT(*) FROM alumnos al WHERE al.apoderado_id = a.id AND al.activo = 1) AS n_alumnos,
         (SELECT GROUP_CONCAT(nombre, ', ') FROM alumnos al WHERE al.apoderado_id = a.id AND al.activo = 1) AS alumnos,
         COALESCE((SELECT SUM(monto) FROM cobros c WHERE c.apoderado_id = a.id AND c.estado = 'paid'), 0) AS pagado,
         COALESCE((SELECT SUM(monto) FROM cobros c WHERE c.apoderado_id = a.id AND c.estado IN ('pending','overdue')), 0) AS pendiente
       FROM apoderados a WHERE a.taller_id = ?
       ORDER BY a.activo DESC, a.nombre`
    )
    .bind(tallerId)
    .all();

  const rows = (results || []).map((r) => ({ ...r, rutFmt: r.rut ? formatRut(r.rut) : null }));
  return json({ ok: true, apoderados: rows });
}
