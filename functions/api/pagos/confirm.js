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

  /* Localizar el/los cobro(s) de este pago. Un pago puede cubrir VARIOS cobros
     (pago múltiple por RUT): todos comparten el mismo flow_token. Respaldo por
     `optional.cobros` (array) si el UPDATE del token en checkout falló. */
  let cobros = (await env.ORDERS_DB.prepare('SELECT * FROM cobros WHERE flow_token = ?').bind(token).all()).results || [];
  if (!cobros.length && payment?.optional) {
    try {
      const o = JSON.parse(payment.optional);
      const ids = Array.isArray(o?.cobros) ? o.cobros : o?.cobro ? [o.cobro] : [];
      for (const id of ids) {
        const c = await env.ORDERS_DB.prepare('SELECT * FROM cobros WHERE id = ?').bind(id).first();
        if (c) cobros.push(c);
      }
    } catch {
      /* optional no parseable: se ignora */
    }
  }
  if (!cobros.length) {
    // No hay a qué asociarlo. Respondemos 200 para que Flow no reintente infinito.
    console.error('[pagos/confirm] cobro no encontrado para token', token);
    return new Response('OK', { status: 200 });
  }

  const totalEsperado = cobros.reduce((s, c) => s + Number(c.monto), 0);
  if (paid && Number(payment.amount) !== totalEsperado) {
    console.error('[pagos/confirm] DESCUADRE de monto · esperado', totalEsperado, '· Flow reporta', payment.amount, '· cobros', cobros.map((c) => c.id).join(','));
  }

  /* Solo actuamos sobre PAGADA. Un rechazo/anulación deja el cobro 'pending' para
     reintentar. El guard estado!='paid' da idempotencia si Flow reintenta. */
  if (paid) {
    const now = new Date().toISOString();
    try {
      await env.ORDERS_DB.batch(
        cobros.map((c) =>
          env.ORDERS_DB
            .prepare("UPDATE cobros SET estado = 'paid', paid_at = ?, flow_token = ?, flow_order = ? WHERE id = ? AND estado != 'paid'")
            .bind(now, token, payment?.flowOrder ?? c.flow_order ?? null, c.id)
        )
      );
    } catch (e) {
      console.error('[pagos/confirm] no se pudo marcar pagado', cobros.map((c) => c.id).join(','), e.message);
      return new Response('Retry', { status: 500 });
    }
  }

  console.log('[pagos/confirm]', cobros.map((c) => c.id).join(','), 'status', status, paid ? '→ PAGADA' : '');
  return new Response('OK', { status: 200 });
}
