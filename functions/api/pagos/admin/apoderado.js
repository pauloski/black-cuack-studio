/* POST /api/pagos/admin/apoderado
   Header  x-admin-secret: <secreto>
   Body:   { nombre, email, telefono?, activo?, alumnos: [{ nombre, curso? }] }

   Alta/actualización de un apoderado y su set de hijos. En la Fase 1 sirve para
   cargar datos a mano / de prueba; en la Fase 2 el importador de la Google Sheet
   reutiliza exactamente upsertApoderado(). Idempotente por email. */

import { json } from '../../../_lib/flow.js';
import { requireAdmin } from '../../../_lib/admin-auth.js';
import { upsertApoderado, isValidRut } from '../../../_lib/pagos.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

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

  const nombre = String(body?.nombre || '').trim();
  const email = String(body?.email || '').trim().toLowerCase();
  if (!nombre) return json({ error: 'Falta el nombre del apoderado.' }, 400);
  if (!EMAIL_RE.test(email)) return json({ error: 'Email inválido.' }, 400);

  const alumnos = (Array.isArray(body?.alumnos) ? body.alumnos : [])
    .map((a) => ({ nombre: String(a?.nombre || '').trim(), curso: a?.curso ? String(a.curso).trim() : null }))
    .filter((a) => a.nombre);
  if (!alumnos.length) return json({ error: 'Agrega al menos un alumno/a.' }, 400);

  // RUT opcional, pero si viene debe ser válido (necesario para el portal por RUT).
  const rut = body?.rut ? String(body.rut).trim() : '';
  if (rut && !isValidRut(rut)) return json({ error: 'RUT inválido. Revisa el dígito verificador.' }, 400);

  try {
    const r = await upsertApoderado(env.ORDERS_DB, {
      nombre,
      email,
      telefono: body?.telefono ? String(body.telefono).replace(/[^\d]/g, '') : null,
      rut: rut || null,
      activo: body?.activo === false ? 0 : 1,
      alumnos,
    });
    return json({ ok: true, id: r.id, alumnos: alumnos.length });
  } catch (e) {
    console.error('[pagos/admin/apoderado]', e.message);
    return json({ error: 'No se pudo guardar.' }, 500);
  }
}
