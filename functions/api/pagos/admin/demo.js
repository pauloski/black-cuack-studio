/* POST /api/pagos/admin/demo   (header x-admin-secret)
   Carga datos de ejemplo: un taller demo (que acepta beca) + 10 apoderados
   globales (RUT válido, 1-2 hijos), los inscribe, y deja un ejemplo con descuento
   y otro con beca. Los cobros se generan solos (syncTaller). Solo para probar. */

import { json } from '../../../_lib/flow.js';
import { requireAdmin } from '../../../_lib/admin-auth.js';
import { upsertApoderado, getTaller, apoderadoId, listAlumnos, setMembership, syncTaller } from '../../../_lib/pagos.js';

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
    await db.prepare('INSERT INTO talleres (id, nombre, mes_inicio, mes_fin, monto, dia_vencimiento, acepta_beca, activo, created_at) VALUES (?,?,?,?,?,?,1,1,?)')
      .bind(tallerId, 'Taller 2027 (demo)', '2027-03', '2027-12', 35000, 5, now).run();
  }

  // 1) Apoderados globales + hijos.
  for (const [nombre, user, tel, body, hijos] of NOMBRES) {
    await upsertApoderado(db, {
      nombre, email: user + '@demo.cl', telefono: tel, rut: rut(body),
      alumnos: hijos.map((h) => ({ nombre: h, curso: 'Pre-kinder' })),
    });
  }

  // 2) Inscribir a todos en el taller (con todos sus hijos).
  for (const [, user] of NOMBRES) {
    const apId = apoderadoId(user + '@demo.cl');
    const kids = await listAlumnos(db, apId);
    await setMembership(db, { tallerId, apoderadoId: apId, alumnoIds: kids.map((k) => k.id) });
  }

  // 3) Ejemplos: Camila con 15% de descuento; Diego con beca total marzo–mayo.
  await setMembership(db, { tallerId, apoderadoId: apoderadoId('camila.rojas@demo.cl'), descuento_pct: 15 });
  await setMembership(db, { tallerId, apoderadoId: apoderadoId('diego.fuentes@demo.cl'), beca_pct: 100, beca_desde: '2027-03', beca_hasta: '2027-05' });

  const taller = await getTaller(db, tallerId);
  await syncTaller(db, taller);

  return json({ ok: true, taller: tallerId, apoderados: NOMBRES.length, meses: 10 });
}
