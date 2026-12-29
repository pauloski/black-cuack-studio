/* GET /api/whatsapp-config
   Config del botón flotante de WhatsApp desde Sanity, CACHEADA EN EL EDGE.

   JAMstack: js/whatsapp.js pega acá; esta Function colapsa N visitas en ~1 lectura
   a Sanity por minuto por colo. Lectura server-side con SANITY_READ_TOKEN (mismo
   patrón que /api/catalog; el proyecto nuevo exige token para leer contenido).

   Devuelve { config: {...} } con los campos del widget (singleton whatsappConfig). */

import { sanityQuery } from '../_lib/sanity.js';

const TTL = 300; // s (5 min). La config del widget cambia rara vez.

const CONFIG_GROQ =
  '*[_type=="whatsappConfig"][0]{activo,telefono,mensajePredeterminado,' +
  'diasDisponibles,horaInicio,horaFin,ocultarFueraDeHorario,mensajeFueraDeHorario}';

function err(msg, status) {
  return new Response(JSON.stringify({ error: msg }), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

export async function onRequest(context) {
  const { request, env, waitUntil } = context;
  if (request.method !== 'GET') return err('Método no permitido.', 405);

  const cache = caches.default;
  const cacheKey = new Request(new URL('/api/whatsapp-config', request.url).toString(), { method: 'GET' });

  // Capa 1: ¿ya está en el edge? Si sí, no tocamos Sanity.
  const cached = await cache.match(cacheKey);
  if (cached) {
    const hit = new Response(cached.body, cached);
    hit.headers.set('x-bq-cache', 'HIT');
    return hit;
  }

  try {
    const config = await sanityQuery(env, CONFIG_GROQ); // GROQ a la CDN de Sanity
    const body = JSON.stringify({ config: config || null });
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
    console.error('[whatsapp-config]', e.message);
    return err('No pudimos leer la config.', 502);
  }
}
