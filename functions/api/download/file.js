/* GET /api/download/file?t=<token>
   Transmite el archivo de un producto digital desde el bucket R2 privado
   PRODUCTS_BUCKET. La autorización es el token firmado HMAC (lo emite
   /api/download/grant tras verificar email + orden pagada). Soporta Range (206)
   para reanudar descargas grandes; el cupo ya se consumió al emitir el token, así
   que los Range del mismo token NO cuentan de nuevo.

   El token es de vida corta (15 min) y acotado a la ventana de 72 h; además se
   revalida la caducidad del entitlement por si fue revocado/expiró. */

import { verifyDownloadToken, signingSecret, entitlementForToken } from '../../_lib/digital.js';
import { contentTypeFor } from '../../_lib/familias.js';

function headersFor(ent) {
  return {
    'Content-Type': contentTypeFor(ent.r2Key),
    'Content-Disposition': 'attachment; filename="' + (ent.filename || 'descarga').replace(/"/g, '') + '"',
    'Cache-Control': 'private, no-store',
    'X-Robots-Tag': 'noindex, nofollow',
    'Accept-Ranges': 'bytes',
  };
}

export async function onRequest({ request, env }) {
  const method = request.method;
  if (method !== 'GET' && method !== 'HEAD') {
    return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
  }
  if (!env.PRODUCTS_BUCKET) return new Response('Descargas no disponibles', { status: 503 });

  const url = new URL(request.url);
  const token = url.searchParams.get('t') || '';
  const data = await verifyDownloadToken(signingSecret(env), token);
  if (!data) return new Response('Link de descarga inválido o expirado.', { status: 403 });

  const ent = await entitlementForToken(env, data.order, data.productId);
  if (!ent || !ent.r2Key) return new Response('No encontramos el archivo.', { status: 404 });
  if (ent.exp < Math.floor(Date.now() / 1000)) return new Response('El plazo de descarga caducó.', { status: 403 });

  const key = ent.r2Key;
  if (key.includes('..')) return new Response('No encontrado', { status: 404 });
  const headers = headersFor(ent);

  if (method === 'HEAD') {
    const head = await env.PRODUCTS_BUCKET.head(key);
    if (!head) return new Response('No encontrado', { status: 404 });
    headers['Content-Length'] = String(head.size);
    return new Response(null, { status: 200, headers });
  }

  // Range (reanudar descarga). Mismo patrón que functions/media/[[path]].js.
  const rangeHeader = request.headers.get('Range');
  let getOpts = {};
  if (rangeHeader) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
    if (m) {
      const startStr = m[1], endStr = m[2];
      if (startStr === '' && endStr !== '') getOpts = { range: { suffix: Number(endStr) } };
      else if (startStr !== '' && endStr === '') getOpts = { range: { offset: Number(startStr) } };
      else if (startStr !== '' && endStr !== '') getOpts = { range: { offset: Number(startStr), length: Number(endStr) - Number(startStr) + 1 } };
    }
  }

  const object = await env.PRODUCTS_BUCKET.get(key, getOpts);
  if (!object || !object.body) {
    if (rangeHeader) {
      const head = await env.PRODUCTS_BUCKET.head(key);
      if (head) return new Response('Range Not Satisfiable', { status: 416, headers: { 'Content-Range': 'bytes */' + head.size, ...headers } });
    }
    return new Response('No encontramos el archivo.', { status: 404 });
  }

  const total = object.size;
  if (rangeHeader && object.range) {
    const offset = object.range.offset || 0;
    const length = object.range.length != null ? object.range.length : (total - offset);
    headers['Content-Range'] = 'bytes ' + offset + '-' + (offset + length - 1) + '/' + total;
    headers['Content-Length'] = String(length);
    return new Response(object.body, { status: 206, headers });
  }

  headers['Content-Length'] = String(total);
  return new Response(object.body, { status: 200, headers });
}
