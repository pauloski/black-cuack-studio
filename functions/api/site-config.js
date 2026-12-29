/* GET /api/site-config
   Configuración pública del sitio desde Sanity (singleton siteConfig), CACHEADA
   EN EL EDGE. Hoy solo el interruptor de la tienda. Lo consume js/storefront.js
   en todas las páginas para mostrar/ocultar lo comercial (setStoreVisible).

   Devuelve { storeEnabled: boolean }. En error devuelve { storeEnabled: null }
   (200) para que el frontend conserve su fallback de config.js y no se rompa. */

import { sanityQuery } from '../_lib/sanity.js';

const TTL = 300; // s (5 min). Cambia rara vez; el toggle tarda esto en reflejarse.
const GROQ = '*[_type=="siteConfig"][0]{storeEnabled}';

export async function onRequest(context) {
  const { request, env, waitUntil } = context;
  if (request.method !== 'GET') {
    return new Response(JSON.stringify({ error: 'Método no permitido.' }), {
      status: 405, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }

  const cache = caches.default;
  const cacheKey = new Request(new URL('/api/site-config', request.url).toString(), { method: 'GET' });

  const cached = await cache.match(cacheKey);
  if (cached) {
    const hit = new Response(cached.body, cached);
    hit.headers.set('x-bq-cache', 'HIT');
    return hit;
  }

  try {
    const cfg = await sanityQuery(env, GROQ);
    // Default seguro: tienda apagada si no hay documento o falta el campo.
    const storeEnabled = !!(cfg && cfg.storeEnabled === true);
    const body = JSON.stringify({ storeEnabled });
    const response = new Response(body, {
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=' + TTL + ', s-maxage=' + TTL,
        'x-bq-cache': 'MISS',
      },
    });
    waitUntil(cache.put(cacheKey, response.clone()));
    return response;
  } catch (e) {
    console.error('[site-config]', e.message);
    // Falla segura: null → el frontend conserva el fallback de config.js.
    return new Response(JSON.stringify({ storeEnabled: null }), {
      status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }
}
