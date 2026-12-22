/* POST /api/pagos/confirm — webhook servidor-a-servidor de Flow (fuente de verdad).

   Flow manda { token } y espera 200. El token NO es prueba de pago: se consulta
   payment/getStatus y se confía solo en esa respuesta firmada. Mismo patrón que
   /api/flow/confirm, pero marca el COBRO mensual como pagado (idempotente). */

import { flowGet, FLOW_STATUS } from '../../_lib/flow.js';

export async function onRequest({ request, env }) {
  if (request.method !== 'POST') return new Response('Method Not Allowed', { status: 405 });

  if (!env.ORDERS_DB) {
    console.error('[pagos/confirm] CRÍTICO: falta el binding ORDERS_DB. Pago sin registrar.');
    return new Response('Retry', { status: 500 });
  }

  let token;
  try {
    const form = await request.formData();
    token = String(form.get('token') || '');
  } catch {
    return new Response('Bad Request', { status: 400 });
  }
  if (!token) return new Response('Bad Request', { status: 400 });

  let payment;
  try {
    payment = await flowGet(env, '/payment/getStatus', { token });
  } catch (e) {
    // 500 → Flow reintenta. Preferible a dar por cerrado un cobro a ciegas.
    console.error('[pagos/confirm] getStatus falló:', e.message);
    return new Response('Retry', { status: 500 });
  }

  const status = Number(payment?.status);
  const paid = status === FLOW_STATUS.PAID;

  /* Localizar el cobro: por el token del intento, o por `optional.cobro` (respaldo
     si el UPDATE del token en checkout falló). */
  let cobro = await env.ORDERS_DB.prepare('SELECT * FROM cobros WHERE flow_token = ?').bind(token).first();
  if (!cobro && payment?.optional) {
    try {
      const o = JSON.parse(payment.optional);
      if (o?.cobro) cobro = await env.ORDERS_DB.prepare('SELECT * FROM cobros WHERE id = ?').bind(o.cobro).first();
    } catch {
      /* optional no parseable: se ignora */
    }
  }
  if (!cobro) {
    // No hay a qué asociarlo. Respondemos 200 para que Flow no reintente infinito.
    console.error('[pagos/confirm] cobro no encontrado para token', token);
    return new Response('OK', { status: 200 });
  }

  if (paid && Number(payment.amount) !== Number(cobro.monto)) {
    console.error('[pagos/confirm] DESCUADRE de monto en', cobro.id, '· esperado', cobro.monto, '· Flow reporta', payment.amount);
  }

  /* Solo actuamos sobre PAGADA. Un rechazo/anulación deja el cobro 'pending' para
     que el apoderado pueda reintentar con el mismo link. El guard estado!='paid'
     da idempotencia si Flow reintenta el webhook. */
  if (paid) {
    try {
      await env.ORDERS_DB
        .prepare("UPDATE cobros SET estado = 'paid', paid_at = ?, flow_token = ?, flow_order = ? WHERE id = ? AND estado != 'paid'")
        .bind(new Date().toISOString(), token, payment?.flowOrder ?? cobro.flow_order ?? null, cobro.id)
        .run();
    } catch (e) {
      console.error('[pagos/confirm] no se pudo marcar pagado', cobro.id, e.message);
      return new Response('Retry', { status: 500 });
    }
  }

  console.log('[pagos/confirm]', cobro.id, 'status', status, paid ? '→ PAGADA' : '');
  return new Response('OK', { status: 200 });
}
