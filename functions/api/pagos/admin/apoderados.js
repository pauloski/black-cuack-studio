/* GET /api/pagos/admin/apoderados   (header x-admin-secret)
   Lista GLOBAL de apoderados: hijos, talleres a los que pertenece, pagado/pendiente
   total y la alerta de la cuota pendiente más próxima (en cualquier taller). */

import { json } from '../../../_lib/flow.js';
import { requireAdmin } from '../../../_lib/admin-auth.js';
import { formatRut, pagoAlerta } from '../../../_lib/pagos.js';

export async function onRequest({ request, env }) {
  if (request.method !== 'GET') return json({ error: 'Método no permitido.' }, 405);
  if (!env.ORDERS_DB) return json({ error: 'D1 no disponible.' }, 503);
  const denied = requireAdmin(request, env);
  if (denied) return denied;

  const { results } = await env.ORDERS_DB.prepare(
    `SELECT a.id, a.nombre, a.email, a.rut, a.activo,
       (SELECT COUNT(*) FROM alumnos al WHERE al.apoderado_id=a.id AND al.activo=1) n_alumnos,
       (SELECT GROUP_CONCAT(al.nombre, ', ') FROM alumnos al WHERE al.apoderado_id=a.id AND al.activo=1) alumnos,
       (SELECT GROUP_CONCAT(t.nombre, ' · ') FROM membresias m JOIN talleres t ON t.id=m.taller_id WHERE m.apoderado_id=a.id AND m.activo=1) talleres,
       (SELECT COUNT(*) FROM membresias m WHERE m.apoderado_id=a.id AND m.activo=1) n_talleres,
       (SELECT COUNT(*) FROM cobros c WHERE c.apoderado_id=a.id AND c.estado='paid') n_pagos,
       COALESCE((SELECT SUM(monto) FROM cobros c WHERE c.apoderado_id=a.id AND c.estado='paid'),0) pagado,
       COALESCE((SELECT SUM(monto) FROM cobros c WHERE c.apoderado_id=a.id AND c.estado IN ('pending','overdue')),0) pendiente,
       (SELECT MIN(c.periodo || '-' || substr('0' || t.dia_vencimiento, -2))
          FROM cobros c JOIN talleres t ON t.id=c.taller_id
          WHERE c.apoderado_id=a.id AND c.estado IN ('pending','overdue')) prox_due
     FROM apoderados a ORDER BY a.activo DESC, a.nombre`
  ).all();

  const rows = (results || []).map((r) => {
    let alerta = { nivel: 0, label: '' };
    if (r.prox_due && r.activo) alerta = pagoAlerta(r.prox_due.slice(0, 7), Number(r.prox_due.slice(8, 10)), 'pending');
    // Estado del apoderado (global).
    let estado = 'sin-taller';
    if (!r.activo) estado = 'pausado';
    else if (r.n_talleres > 0) estado = 'activo';
    else if (r.n_pagos > 0) estado = 'finalizado';
    const deletable = r.n_talleres === 0 && r.n_pagos === 0;
    return { ...r, rutFmt: r.rut ? formatRut(r.rut) : null, alerta, estado, deletable };
  });
  return json({ ok: true, apoderados: rows });
}
