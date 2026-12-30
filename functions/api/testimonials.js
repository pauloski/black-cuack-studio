/* GET /api/testimonials
   Testimonios/reseñas curados desde Sanity (dataset público), CACHEADOS EN EL
   EDGE, para la sección de testimonios del sitio. Solo trae los marcados como
   "destacado" (mostrar en el sitio), ordenados por `orden` y luego por fecha.

   Devuelve { testimonials: [...] }. En error devuelve { testimonials: [] } (200)
   para que la sección simplemente no se muestre y nada se rompa. El dataset es
   público y de solo lectura → la respuesta no lleva secretos. */

import { sanityQuery } from '../_lib/sanity.js';

const TTL = 300; // s (5 min). Cambian rara vez.
const GROQ =
  '*[_type=="testimonial" && destacado==true]|order(coalesce(orden,999) asc, fecha desc){' +
  '"id":_id,nombre,rol,texto,rating,fuente,"avatar":avatar.asset->url,fecha}';

function jsonResponse(obj, { status = 200, cache = false } = {}) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cache ? 'public, max-age=' + TTL + ', s-maxage=' + TTL : 'no-store',
    },
  });
}

export async function onRequest(context) {
  const { request, env, waitUntil } = context;
  if (request.method !== 'GET') return jsonResponse({ error: 'Método no permitido.' }, { status: 405 });

  const cache = caches.default;
  const cacheKey = new Request(new URL('/api/testimonials', request.url).toString(), { method: 'GET' });

  const cached = await cache.match(cacheKey);
  if (cached) {
    const hit = new Response(cached.body, cached);
    hit.headers.set('x-bq-cache', 'HIT');
    return hit;
  }

  try {
    const rows = await sanityQuery(env, GROQ);
    const testimonials = (Array.isArray(rows) ? rows : []).map((t) => ({
      id: t.id,
      nombre: t.nombre || '',
      rol: t.rol || '',
      texto: t.texto || '',
      rating: Math.max(1, Math.min(5, Math.round(Number(t.rating) || 5))),
      fuente: t.fuente || '',
      avatar: t.avatar || '',
      fecha: t.fecha || '',
    }));
    const response = new Response(JSON.stringify({ testimonials }), {
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=' + TTL + ', s-maxage=' + TTL,
        'x-bq-cache': 'MISS',
      },
    });
    waitUntil(cache.put(cacheKey, response.clone()));
    return response;
  } catch (e) {
    console.error('[testimonials]', e.message);
    return jsonResponse({ testimonials: [] }, { status: 200 });
  }
}
