/* POST /api/pagos/return — aterrizaje del navegador tras pagar.

   Flow devuelve al cliente con un POST. Esto es solo presentación: el cobro se da
   por válido en /api/pagos/confirm (corre aunque el apoderado cierre el navegador).
   Redirige a la página de pago con el estado y el monto, para mostrar un mensaje
   de confirmación claro (sirve igual para pago individual o múltiple). */

import { flowGet, FLOW_STATUS } from '../../_lib/flow.js';

const PAGE = '/animakids/pagos';
const seeOther = (location) => new Response(null, { status: 303, headers: { Location: location } });

export async function onRequest({ request, env }) {
  if (request.method !== 'POST' && request.method !== 'GET') {
    return new Response('Method Not Allowed', { status: 405 });
  }

  let token = '';
  try {
    if (request.method === 'POST') {
      const form = await request.formData();
      token = String(form.get('token') || '');
    } else {
      token = new URL(request.url).searchParams.get('token') || '';
    }
  } catch {
    /* cae a estado desconocido */
  }

  if (!token) return seeOther(PAGE + '?status=unknown');

  let payment;
  try {
    payment = await flowGet(env, '/payment/getStatus', { token });
  } catch (e) {
    console.error('[pagos/return] getStatus falló:', e.message);
    return seeOther(PAGE + '?status=unknown');
  }

  const status = Number(payment?.status);
  const label =
    status === FLOW_STATUS.PAID ? 'paid'
      : status === FLOW_STATUS.REJECTED ? 'rejected'
        : status === FLOW_STATUS.CANCELED ? 'canceled'
          : 'pending';

  const amt = Number(payment?.amount) || 0;
  return seeOther(PAGE + '?status=' + label + (amt ? '&amt=' + amt : ''));
}
