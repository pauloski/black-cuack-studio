/* POST /api/pagos/checkout
   Body: { "c": "<token firmado del link>" }
   Respuesta: { "redirect": "https://www.flow.cl/app/web/pay.php?token=..." }

   Crea el pago en Flow por el monto CONGELADO del cobro. El navegador nunca fija
   el monto: se lee de D1. Reutiliza _lib/flow.js (firma HMAC server-side). */

import { flowPost, json } from '../../_lib/flow.js';
import { verifyLink, getCobroJoin, periodLabel } from '../../_lib/pagos.js';

export async function onRequest({ request, env }) {
  if (request.method !== 'POST') return json({ error: 'Método no permitido.' }, 405);
  if (!env.ORDERS_DB) return json({ error: 'El pago no está disponible en este momento.' }, 503);
  if (!env.PAGOS_LINK_SECRET) {
    console.error('[pagos/checkout] falta PAGOS_LINK_SECRET.');
    return json({ error: 'Pagos no configurado.' }, 503);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'JSON inválido.' }, 400);
  }

  const cobroId = await verifyLink(env.PAGOS_LINK_SECRET, String(body?.c || ''));
  if (!cobroId) return json({ error: 'Link inválido.' }, 400);

  const cobro = await getCobroJoin(env.ORDERS_DB, cobroId);
  if (!cobro) return json({ error: 'Cobro no encontrado.' }, 404);
  if (cobro.estado === 'paid') return json({ error: 'Esta mensualidad ya está pagada.', paid: true }, 409);

  // No permitir pagar este mes si hay uno ANTERIOR pendiente (mismo apoderado+taller).
  const antes = await env.ORDERS_DB
    .prepare("SELECT MIN(periodo) primero FROM cobros WHERE apoderado_id=? AND taller_id=? AND estado IN ('pending','overdue') AND periodo < ?")
    .bind(cobro.apoderado_id, cobro.taller_id, cobro.periodo)
    .first();
  if (antes?.primero) {
    return json({ error: `Primero debes pagar los meses anteriores pendientes (desde ${periodLabel(antes.primero)}). Ingresa tu RUT en el portal de pagos para pagarlos en orden.` }, 409);
  }

  const amount = Number(cobro.monto);
  if (!(amount >= 350)) {
    // Flow rechaza montos < 350 CLP. No deberíamos llegar acá (el monto se congela
    // al generar), pero si pasa, mejor avisar que intentar cobrar y fallar.
    console.error('[pagos/checkout] monto inválido en', cobroId, '→', cobro.monto);
    return json({ error: 'Monto inválido para este cobro. Escríbenos y lo resolvemos.' }, 400);
  }

  const origin = new URL(request.url).origin;
  const commerceOrder = 'PAG-' + cobro.periodo.replace('-', '') + '-' + crypto.randomUUID().split('-')[0].toUpperCase();

  const params = {
    commerceOrder,
    subject: ('Mensualidad ' + periodLabel(cobro.periodo) + ' · ' + (cobro.taller_nombre || 'Taller')).slice(0, 255),
    currency: 'CLP',
    amount,
    email: cobro.apoderado_email,
    urlConfirmation: origin + '/api/pagos/confirm',
    urlReturn: origin + '/api/pagos/return',
    /* `optional` viaja a Flow y vuelve en getStatus: lo usamos para reconciliar
       el cobro aunque el UPDATE del token falle. No lleva datos sensibles. */
    optional: JSON.stringify({ cobros: [cobroId], apoderado: cobro.apoderado_nombre, alumnos: cobro.alumnos }),
  };

  let created;
  try {
    created = await flowPost(env, '/payment/create', params);
  } catch (e) {
    console.error('[pagos/checkout] flow create:', e.message);
    // Flow valida que el correo del apoderado sea real/entregable (code 1620).
    if (/1620|userEmail|not valid/i.test(e.message)) {
      return json({ error: 'El correo registrado del apoderado no es válido. Avísanos para corregirlo.' }, 400);
    }
    return json({ error: 'No pudimos iniciar el pago. Intenta nuevamente.' }, 502);
  }
  if (!created?.url || !created?.token) {
    console.error('[pagos/checkout] respuesta Flow inesperada:', JSON.stringify(created));
    return json({ error: 'Respuesta inválida de Flow.' }, 502);
  }

  const payUrl = created.url + '?token=' + created.token;

  /* Guardar el token del intento. Si falla, el pago igual existe en Flow y el
     webhook reconcilia por `optional.cobro`, así que redirigimos igual (no
     bloqueamos al apoderado) pero lo dejamos como CRÍTICO para revisar. */
  try {
    await env.ORDERS_DB
      .prepare('UPDATE cobros SET flow_token = ?, flow_order = ?, pay_url = ? WHERE id = ?')
      .bind(created.token, created.flowOrder ?? null, payUrl, cobroId)
      .run();
  } catch (e) {
    console.error('[pagos/checkout] CRÍTICO: no se guardó el token de', cobroId, '· token', created.token, '·', e.message);
  }

  return json({ redirect: payUrl });
}
