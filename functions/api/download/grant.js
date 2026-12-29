/* POST /api/download/grant
   Entrega 100% web de productos digitales (sin email saliente). Dos factores:
   nº de orden (aleatorio, no enumerable) + email del comprador.

   Body:
   - { order, email }              → LISTA las descargas disponibles (no consume cupo).
   - { order, email, productId }   → EMITE un link firmado para ese producto (consume 1 cupo).

   Respuestas (siempre con `ok`):
   - lista: { ok:true, items:[{ productId, title, filename, remaining, expiresAt, available }] }
   - emitir: { ok:true, url, filename, title, remaining }
   - error:  { ok:false, error }  con el status HTTP correspondiente. */

import { json } from '../../_lib/flow.js';
import { ORDER_CODE_RE } from '../../_lib/brand.js';
import { listDownloads, grantDownload } from '../../_lib/digital.js';

export async function onRequest({ request, env }) {
  if (request.method !== 'POST') return json({ ok: false, error: 'Método no permitido.' }, 405);
  if (!env.ORDERS_KV) return json({ ok: false, error: 'Descargas no disponibles.' }, 503);

  let body;
  try { body = await request.json(); } catch { return json({ ok: false, error: 'JSON inválido.' }, 400); }

  const code = String(body?.order || '').trim().toUpperCase();
  const email = String(body?.email || '').trim().toLowerCase();
  const productId = body?.productId ? String(body.productId).trim() : '';

  if (!ORDER_CODE_RE.test(code)) return json({ ok: false, error: 'Número de orden inválido.' }, 400);
  if (!email || email.length > 120) return json({ ok: false, error: 'Necesitamos el email de la compra.' }, 400);

  // ordercode:<commerceOrder> → token de Flow (índice escrito en el checkout).
  const token = await env.ORDERS_KV.get('ordercode:' + code);
  if (!token) return json({ ok: false, error: 'No encontramos esa orden.' }, 404);
  const order = await env.ORDERS_KV.get('order:' + token, 'json');
  if (!order) return json({ ok: false, error: 'No encontramos esa orden.' }, 404);

  // La descarga solo se libera con el pago acreditado (fuente de verdad: confirm).
  if (order.status !== 'paid') {
    return json({ ok: false, error: 'Esta orden aún no está pagada.', pago: order.status || 'pending' }, 409);
  }

  const origin = new URL(request.url).origin;

  if (productId) {
    const r = await grantDownload(env, order, email, productId, origin);
    return json(r, r.ok ? 200 : 403);
  }

  const r = await listDownloads(env, order, email);
  if (r.ok) return json(r, 200);
  // Email equivocado → 403; nada que listar → 404.
  return json(r, /email/i.test(r.error || '') ? 403 : 404);
}
