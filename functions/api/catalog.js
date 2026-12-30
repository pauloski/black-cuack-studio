/* GET /api/catalog
   Catálogo desde Sanity (dataset público) CACHEADO EN EL EDGE, para el storefront.

   JAMstack: el frontend estático pega acá; esta Function colapsa N visitas en
   ~1 lectura a la CDN de Sanity por minuto por colo, y entrega los datos ya
   normalizados (imágenes resueltas, variantes planas, `details` convertido a
   HTML) para que js/api.js casi no tenga que mapear.

   Dos capas de caché:
     1. Cache API (`caches.default`): cacheamos NUESTRA respuesta. En un HIT la
        Function retorna sin tocar Sanity. Observable por `x-bq-cache: HIT|MISS`.
     2. `cf.cacheEverything` sobre la subrequest a Sanity (en _lib/sanity.js).

   El dataset es PÚBLICO y de solo lectura → la respuesta no lleva secretos. */

import { fetchCatalog } from '../_lib/sanity.js';
import { portableTextToHtml } from '../_lib/portable-text.js';

const TTL = 300; // s (5 min). El catálogo cambia rara vez. El stock EN VIVO va por
                 // /api/stock (caché propia de 15 s) y NO se ve afectado.

function err(msg, status) {
  return new Response(JSON.stringify({ error: msg }), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

// Producto de Sanity → objeto que espera el frontend (js/api.js / storefront.js).
function toFrontend(p) {
  return {
    id: p.id,
    product_title: p.product_title || '',
    descripcion: p.description || '',
    category: p.category || '',
    price: Math.round(Number(p.price) || 0),
    stock: p.stock != null ? Number(p.stock) : null,
    image_url: p.image_url || '',                 // URL base de Sanity (el frontend añade ?w&fm)
    image_views: (p.image_views || []).filter(Boolean),
    // Producto digital: el frontend lo usa para rotular y saltar el envío. La clave
    // R2 (digitalKey) NUNCA se expone aquí — vive solo del lado servidor.
    digital: !!p.digital,
    detalles_html: portableTextToHtml(p.details), // ya listo para inyectar
    variants: (p.variants || []).map((v) => ({
      size: v.size || '',
      color: v.color || '',
      design: v.design || '',
      price: Math.round(Number(v.price != null ? v.price : p.price) || 0),
      initial_stock: v.stock != null ? Number(v.stock) : null,
    })),
  };
}

export async function onRequest(context) {
  const { request, env, waitUntil } = context;
  if (request.method !== 'GET') return err('Método no permitido.', 405);

  // Clave de caché normalizada: misma para todos los visitantes.
  const cache = caches.default;
  const cacheKey = new Request(new URL('/api/catalog', request.url).toString(), { method: 'GET' });

  // Capa 1: ¿ya está en el edge? Si sí, no tocamos Sanity.
  const cached = await cache.match(cacheKey);
  if (cached) {
    const hit = new Response(cached.body, cached);
    hit.headers.set('x-bq-cache', 'HIT');
    return hit;
  }

  try {
    const products = await fetchCatalog(env); // GROQ a la CDN de Sanity (cacheEverything)
    // "Mostrar en la tienda": productos con visible=false NO se listan en la tienda
    // (p.ej. productos que se venden solo desde una landing). El checkout SÍ los
    // precia (getCatalog no filtra), así que la compra por landing sigue funcionando.
    const visibles = products.filter((p) => p.visible !== false);
    const body = JSON.stringify({ products: visibles.map(toFrontend) });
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
    console.error('[catalog]', e.message);
    return err('No pudimos leer el catálogo.', 502);
  }
}
