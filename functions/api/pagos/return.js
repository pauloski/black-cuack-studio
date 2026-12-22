/* POST /api/pagos/return — aterrizaje del navegador tras pagar.

   Flow devuelve al cliente con un POST. Esto es solo presentación: el cobro se da
   por válido en /api/pagos/confirm (corre aunque el apoderado cierre el navegador).
   Redirige a la página de pago con el estado y, si se puede, re-firma el link para
   que la página muestre el detalle del cobro. */

import { flowGet, FLOW_STATUS } from '../../_lib/flow.js';
import { signLink } from '../../_lib/pagos.js';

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

  // Re-firmar el link (desde optional.cobro) para que la página recupere el detalle.
  let c = '';
  try {
    if (payment?.optional && env.PAGOS_LINK_SECRET) {
      const o = JSON.parse(payment.optional);
      if (o?.cobro) c = await signLink(env.PAGOS_LINK_SECRET, o.cobro);
    }
  } catch {
    /* sin link: la página mostrará solo el estado */
  }

  const q = (c ? 'c=' + encodeURIComponent(c) + '&' : '') + 'status=' + label;
  return seeOther(PAGE + '?' + q);
}
