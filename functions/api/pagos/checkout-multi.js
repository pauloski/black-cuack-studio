/* POST /api/pagos/checkout-multi — { rut, ids: [cobroId, ...] }
   Pago múltiple por RUT: paga varias mensualidades pendientes en UNA sola
   transacción Flow. Los cobros seleccionados comparten el mismo flow_token, así
   el webhook (confirm) los marca todos pagados al confirmar. El monto se calcula
   server-side sumando los cobros reales (nunca se confía en el navegador). */

import { flowPost, json } from '../../_lib/flow.js';
import { pendingCobrosForRut, isValidRut, periodLabel, cleanRut } from '../../_lib/pagos.js';

export async function onRequest({ request, env }) {
  if (request.method !== 'POST') return json({ error: 'Método no permitido.' }, 405);
  if (!env.ORDERS_DB) return json({ error: 'El pago no está disponible.' }, 503);

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'JSON inválido.' }, 400);
  }

  const rut = String(body?.rut || '');
  if (!isValidRut(rut)) return json({ error: 'RUT inválido.' }, 400);

  const ids = Array.isArray(body?.ids) ? body.ids.map(String) : [];
  if (!ids.length) return json({ error: 'Selecciona al menos una mensualidad.' }, 400);

  // Solo cobros pendientes que REALMENTE pertenecen a ese RUT.
  const cobros = await pendingCobrosForRut(env.ORDERS_DB, rut, ids);
  if (!cobros.length) return json({ error: 'Esas mensualidades ya están pagadas o no existen.' }, 409);

  const amount = cobros.reduce((s, c) => s + Number(c.monto), 0);
  if (!(amount >= 350)) return json({ error: 'Monto inválido.' }, 400);

  // Orden de pago: no se puede pagar un mes dejando pendiente uno ANTERIOR (del mismo
  // taller). Se valida contra TODAS las cuotas pendientes del RUT, no solo las enviadas.
  const selByTaller = {};
  for (const c of cobros) (selByTaller[c.taller_id] = selByTaller[c.taller_id] || new Set()).add(c.periodo);
  const tallerIds = Object.keys(selByTaller);
  const marks = tallerIds.map(() => '?').join(',');
  const { results: allPend } = await env.ORDERS_DB
    .prepare(`SELECT c.taller_id, c.periodo FROM cobros c JOIN apoderados a ON a.id=c.apoderado_id
              WHERE a.rut=? AND a.activo=1 AND c.estado IN ('pending','overdue') AND c.taller_id IN (${marks})`)
    .bind(cleanRut(rut), ...tallerIds).all();
  for (const tId of tallerIds) {
    const maxSel = [...selByTaller[tId]].sort().at(-1);
    const faltan = (allPend || []).filter((p) => p.taller_id === tId && p.periodo < maxSel && !selByTaller[tId].has(p.periodo));
    if (faltan.length) {
      const primero = faltan.map((f) => f.periodo).sort()[0];
      return json({ error: `Debes pagar primero los meses anteriores pendientes (desde ${periodLabel(primero)}). No se pueden saltar cuotas.` }, 400);
    }
  }

  const origin = new URL(request.url).origin;
  const periodos = cobros.map((c) => c.periodo).sort();
  const commerceOrder = 'PAG-MX-' + crypto.randomUUID().split('-')[0].toUpperCase();

  const params = {
    commerceOrder,
    subject: ('Mensualidades ' + periodos.map(periodLabel).join(', ') + ' · ' + (cobros[0].taller_nombre || 'Taller')).slice(0, 255),
    currency: 'CLP',
    amount,
    email: cobros[0].apoderado_email,
    urlConfirmation: origin + '/api/pagos/confirm',
    urlReturn: origin + '/api/pagos/return',
    optional: JSON.stringify({ cobros: cobros.map((c) => c.id), apoderado: cobros[0].apoderado_nombre }),
  };

  let created;
  try {
    created = await flowPost(env, '/payment/create', params);
  } catch (e) {
    console.error('[pagos/checkout-multi] flow create:', e.message);
    // Flow valida que el correo del apoderado sea real/entregable (code 1620).
    if (/1620|userEmail|not valid/i.test(e.message)) {
      return json({ error: 'El correo registrado del apoderado no es válido. Avísanos para corregirlo.' }, 400);
    }
    return json({ error: 'No pudimos iniciar el pago. Intenta nuevamente.' }, 502);
  }
  if (!created?.url || !created?.token) {
    console.error('[pagos/checkout-multi] respuesta Flow inesperada:', JSON.stringify(created));
    return json({ error: 'Respuesta inválida de Flow.' }, 502);
  }

  const payUrl = created.url + '?token=' + created.token;
  try {
    await env.ORDERS_DB.batch(
      cobros.map((c) =>
        env.ORDERS_DB
          .prepare('UPDATE cobros SET flow_token = ?, flow_order = ?, pay_url = ? WHERE id = ?')
          .bind(created.token, created.flowOrder ?? null, payUrl, c.id)
      )
    );
  } catch (e) {
    // El pago existe en Flow; el webhook reconcilia por optional.cobros. No bloqueamos.
    console.error('[pagos/checkout-multi] CRÍTICO: no se guardó el token ·', cobros.map((c) => c.id).join(','), '·', e.message);
  }

  return json({ redirect: payUrl, total: amount, n: cobros.length });
}
