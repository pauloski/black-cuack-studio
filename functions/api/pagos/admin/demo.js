/* POST /api/pagos/admin/demo   (header x-admin-secret)
   Carga datos de ejemplo: un taller demo (que acepta beca) + 10 apoderados
   globales (RUT válido, 1-2 hijos), los inscribe, y deja un ejemplo con descuento
   y otro con beca. Los cobros se generan solos (syncTaller). Solo para probar. */

import { json } from '../../../_lib/flow.js';
import { requireAdmin } from '../../../_lib/admin-auth.js';
import { upsertApoderado, getTaller, apoderadoId, listAlumnos, setMembership, syncTaller, cobroId } from '../../../_lib/pagos.js';

const WA_GRUPO_DEMO = 'https://chat.whatsapp.com/DEMOtaller1234567890';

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
  const cursoId = 'taller-encurso-demo';
  const now = new Date().toISOString();
  if (!(await getTaller(db, tallerId))) {
    await db.prepare('INSERT INTO talleres (id, nombre, mes_inicio, mes_fin, monto, dia_vencimiento, acepta_beca, wa_grupo, activo, created_at) VALUES (?,?,?,?,?,?,1,?,1,?)')
      .bind(tallerId, 'Taller 2027 (demo)', '2027-03', '2027-12', 35000, 5, WA_GRUPO_DEMO, now).run();
  }
  // Taller EN CURSO: meses pasados → cuotas atrasadas + pagos previos (para ver atrasos y trazabilidad).
  if (!(await getTaller(db, cursoId))) {
    await db.prepare('INSERT INTO talleres (id, nombre, mes_inicio, mes_fin, monto, dia_vencimiento, acepta_beca, wa_grupo, activo, created_at) VALUES (?,?,?,?,?,?,1,?,1,?)')
      .bind(cursoId, 'Taller en curso (demo)', '2026-10', '2027-07', 32000, 5, WA_GRUPO_DEMO, now).run();
  }
  // Asegura el link de grupo aunque los talleres ya existieran de una carga previa.
  await db.prepare('UPDATE talleres SET wa_grupo = ? WHERE id IN (?, ?) AND (wa_grupo IS NULL OR wa_grupo = "")').bind(WA_GRUPO_DEMO, tallerId, cursoId).run();

  // 1) Apoderados globales + hijos.
  for (const [nombre, user, tel, body, hijos] of NOMBRES) {
    await upsertApoderado(db, {
      nombre, email: user + '@demo.cl', telefono: tel, rut: rut(body),
      alumnos: hijos.map((h) => ({ nombre: h, curso: 'Pre-kinder' })),
    });
  }

  // 2) Inscribir a todos en el taller 2027 (con todos sus hijos) + 6 en el taller en curso.
  for (const [, user] of NOMBRES) {
    const apId = apoderadoId(user + '@demo.cl');
    const kids = await listAlumnos(db, apId);
    await setMembership(db, { tallerId, apoderadoId: apId, alumnoIds: kids.map((k) => k.id) });
  }
  const enCurso = NOMBRES.slice(0, 6);
  for (const [, user] of enCurso) {
    const apId = apoderadoId(user + '@demo.cl');
    const kids = await listAlumnos(db, apId);
    await setMembership(db, { tallerId: cursoId, apoderadoId: apId, alumnoIds: kids.map((k) => k.id) });
  }

  // 3) Ejemplos: Camila con 15% de descuento; Diego con beca total marzo–mayo (taller 2027).
  await setMembership(db, { tallerId, apoderadoId: apoderadoId('camila.rojas@demo.cl'), descuento_pct: 15 });
  await setMembership(db, { tallerId, apoderadoId: apoderadoId('diego.fuentes@demo.cl'), beca_pct: 100, beca_desde: '2027-03', beca_hasta: '2027-05' });

  await syncTaller(db, await getTaller(db, tallerId));
  await syncTaller(db, await getTaller(db, cursoId));

  // 4) Simular pagos previos en el taller en curso (deja Oct/Nov/Dic con distinto avance
  //    → algunos quedan atrasados para ver los botones de DM personal).
  const apId = (u) => apoderadoId(u + '@demo.cl');
  const paid = [
    // [usuario, periodos pagados]
    ['camila.rojas', ['2026-10', '2026-11', '2026-12']],
    ['diego.fuentes', ['2026-10', '2026-11', '2026-12']],
    ['valentina.soto', ['2026-10', '2026-11']],
    ['matias.herrera', ['2026-10', '2026-11']],
    ['francisca.diaz', ['2026-10']],
    // sebastian.munoz: nada pagado → todo atrasado
  ];
  const upd = [];
  for (const [u, pers] of paid) {
    for (const per of pers) {
      upd.push(
        db.prepare("UPDATE cobros SET estado='paid', paid_at=?, flow_order=? WHERE id=? AND estado!='paid'")
          .bind(`${per}-06T12:00:00.000Z`, 'DEMO-' + per.replace('-', ''), cobroId(cursoId, apId(u), per))
      );
    }
  }
  if (upd.length) await db.batch(upd);

  // 5) Trazabilidad de ejemplo: dos envíos al grupo para Diciembre (avance creciente).
  await db.prepare('DELETE FROM envios WHERE taller_id = ?').bind(cursoId).run();
  await db.batch([
    db.prepare('INSERT INTO envios (id, taller_id, periodo, tipo, mensaje, n_pagados, n_total, enviado_at) VALUES (?,?,?,?,?,?,?,?)')
      .bind(cursoId + ':2026-12:1', cursoId, '2026-12', 'grupo', 'Recordatorio de diciembre (demo)', 1, 6, '2026-12-05T13:00:00.000Z'),
    db.prepare('INSERT INTO envios (id, taller_id, periodo, tipo, mensaje, n_pagados, n_total, enviado_at) VALUES (?,?,?,?,?,?,?,?)')
      .bind(cursoId + ':2026-12:2', cursoId, '2026-12', 'grupo', 'Segundo aviso de diciembre (demo)', 2, 6, '2026-12-12T13:00:00.000Z'),
  ]);

  return json({ ok: true, talleres: [tallerId, cursoId], apoderados: NOMBRES.length });
}
