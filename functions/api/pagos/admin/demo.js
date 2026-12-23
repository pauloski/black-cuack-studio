/* POST /api/pagos/admin/demo   (header x-admin-secret)
   Carga datos de ejemplo: un taller demo + 10 apoderados (con RUT válido y 1-2
   hijos) + genera los primeros 3 meses de cobros. Idempotente (upsert por
   taller+email). Solo para probar el panel. */

import { json } from '../../../_lib/flow.js';
import { requireAdmin } from '../../../_lib/admin-auth.js';
import { upsertApoderado, getTaller, generateTaller } from '../../../_lib/pagos.js';

// Dígito verificador (mód. 11) para construir RUTs válidos de ejemplo.
function dv(body) {
  let sum = 0, mul = 2;
  for (let i = body.length - 1; i >= 0; i--) { sum += Number(body[i]) * mul; mul = mul === 7 ? 2 : mul + 1; }
  const r = 11 - (sum % 11);
  return r === 11 ? '0' : r === 10 ? 'K' : String(r);
}
const rut = (body) => body + dv(body);

const NOMBRES = [
  ['Camila Rojas', 'camila.rojas', '56911111111', '11111111', ['Agustín Rojas']],
  ['Diego Fuentes', 'diego.fuentes', '56922222222', '12222222', ['Emilia Fuentes', 'Tomás Fuentes']],
  ['Valentina Soto', 'valentina.soto', '56933333333', '13333333', ['Isidora Soto']],
  ['Matías Herrera', 'matias.herrera', '56944444444', '14444444', ['Benjamín Herrera']],
  ['Francisca Díaz', 'francisca.diaz', '56955555555', '15555555', ['Antonia Díaz', 'Martín Díaz']],
  ['Sebastián Muñoz', 'sebastian.munoz', '56966666666', '16666666', ['Florencia Muñoz']],
  ['Javiera Castro', 'javiera.castro', '56977777777', '17777777', ['Vicente Castro']],
  ['Ignacio Pérez', 'ignacio.perez', '56988888888', '18888888', ['Josefa Pérez', 'Lucas Pérez']],
  ['Antonia Vega', 'antonia.vega', '56999999999', '19999999', ['Maximiliano Vega']],
  ['Rodrigo Morales', 'rodrigo.morales', '56912121212', '20111111', ['Catalina Morales']],
];

export async function onRequest({ request, env }) {
  if (request.method !== 'POST') return json({ error: 'Método no permitido.' }, 405);
  if (!env.ORDERS_DB) return json({ error: 'D1 no disponible.' }, 503);
  const denied = requireAdmin(request, env);
  if (denied) return denied;
  const db = env.ORDERS_DB;

  const tallerId = 'taller-2027-demo';
  const now = new Date().toISOString();
  if (!(await getTaller(db, tallerId))) {
    await db.prepare('INSERT INTO talleres (id, nombre, mes_inicio, mes_fin, monto, dia_vencimiento, activo, created_at) VALUES (?,?,?,?,?,?,1,?)')
      .bind(tallerId, 'Taller 2027 (demo)', '2027-03', '2027-12', 35000, 5, now).run();
  }

  for (const [nombre, user, tel, body, hijos] of NOMBRES) {
    await upsertApoderado(db, {
      taller_id: tallerId,
      nombre,
      email: user + '@demo.cl',
      telefono: tel,
      rut: rut(body),
      alumnos: hijos.map((h) => ({ nombre: h, curso: 'Pre-kinder' })),
    });
  }

  const taller = await getTaller(db, tallerId);
  // Genera los primeros 3 meses para que el panel tenga datos (el resto, con "Generar").
  for (const per of ['2027-03', '2027-04', '2027-05']) {
    await generateTaller(db, taller, per);
  }

  return json({ ok: true, taller: tallerId, apoderados: NOMBRES.length, meses: 3 });
}
