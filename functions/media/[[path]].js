/* ============================================================================
   functions/media/[[path]].js — Stream privado desde R2 (BUCKET).
   La autorización ya la hizo functions/media/_middleware.js.
   - Soporta Range requests (206) → necesario para avanzar el video en iPhone.
   - Content-Type correcto por extensión; Cache-Control: private, no-store.
   - ?download=1 → Content-Disposition: attachment con el nombre original.
   ============================================================================ */
import { contentTypeFor } from '../_lib/familias.js';

function baseHeaders(key) {
  return {
    'Content-Type': contentTypeFor(key),
    'Cache-Control': 'private, no-store',
    'X-Robots-Tag': 'noindex, nofollow',
    'Accept-Ranges': 'bytes',
  };
}

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const key = decodeURIComponent(url.pathname.replace(/^\/media\//, ''));
  if (!key || key.includes('..')) return new Response('Not found', { status: 404 });

  const method = request.method;
  if (method !== 'GET' && method !== 'HEAD') return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });

  const headers = baseHeaders(key);
  if (url.searchParams.get('download') === '1') {
    const name = key.split('/').pop() || 'descarga';
    headers['Content-Disposition'] = `attachment; filename="${name.replace(/"/g, '')}"`;
  }

  if (method === 'HEAD') {
    const head = await env.BUCKET.head(key);
    if (!head) return new Response('Not found', { status: 404 });
    headers['Content-Length'] = String(head.size);
    return new Response(null, { status: 200, headers });
  }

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

  const object = await env.BUCKET.get(key, getOpts);
  if (!object || !object.body) {
    // Puede fallar por un Range inválido (fuera de rango).
    if (rangeHeader) {
      const head = await env.BUCKET.head(key);
      if (head) return new Response('Range Not Satisfiable', { status: 416, headers: { 'Content-Range': `bytes */${head.size}`, ...headers } });
    }
    return new Response('Not found', { status: 404 });
  }

  const total = object.size;
  if (rangeHeader && object.range) {
    const offset = object.range.offset || 0;
    const length = object.range.length != null ? object.range.length : (total - offset);
    const start = offset;
    const end = offset + length - 1;
    headers['Content-Range'] = `bytes ${start}-${end}/${total}`;
    headers['Content-Length'] = String(length);
    return new Response(object.body, { status: 206, headers });
  }

  headers['Content-Length'] = String(total);
  return new Response(object.body, { status: 200, headers });
}
