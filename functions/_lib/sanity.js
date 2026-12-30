/* Lectura del catálogo desde Sanity (dataset PÚBLICO → sin token).

   JAMstack: el frontend estático pega a /api/catalog (cacheado en el edge),
   que a su vez lee de la CDN de Sanity. Mantiene el mismo contrato que antes
   exponía Contentful: getCatalog() devuelve el Map que usa el checkout.

   Config por entorno (con defaults para no tener que tocar bindings):
     SANITY_PROJECT_ID (def. r4go6kkb), SANITY_DATASET (def. production),
     SANITY_API_VERSION (def. 2022-03-07). */

const DEFAULTS = { projectId: 'r4go6kkb', dataset: 'production', apiVersion: '2022-03-07' };

// GROQ: trae el catálogo completo con el mismo vocabulario de campos de antes.
export const CATALOG_GROQ =
  '*[_type=="product"]|order(sku asc){' +
  '"id":sku,"product_title":title,"description":description,category,price,stock,' +
  '"visible":coalesce(visible,true),' +
  '"image_url":image.asset->url,"image_views":imageViews[].asset->url,details,' +
  'digital,"digitalKey":digitalKey,"digitalFilename":digitalFilename,' +
  '"peso_gramos":weightGrams,"alto_cm":heightCm,"ancho_cm":widthCm,"largo_cm":lengthCm,' +
  '"variants":variants[]->{size,color,design,price,stock}}';

function cfg(env) {
  return {
    projectId: env.SANITY_PROJECT_ID || DEFAULTS.projectId,
    dataset: env.SANITY_DATASET || DEFAULTS.dataset,
    apiVersion: env.SANITY_API_VERSION || DEFAULTS.apiVersion,
  };
}

/* Ejecuta una query GROQ. fresh=true usa api.sanity.io (en vivo, para resync);
   si no, apicdn.sanity.io (CDN cacheada, lo normal).

   Lectura: si hay SANITY_READ_TOKEN en el entorno, se envía como Bearer (solo del
   lado servidor, nunca al browser). Si no, se intenta anónimo (dataset público).
   El token da robustez cuando el acceso público aún no está activo. */
export async function sanityQuery(env, query, opts = {}) {
  const { projectId, dataset, apiVersion } = cfg(env);
  const host = opts.fresh ? 'api.sanity.io' : 'apicdn.sanity.io';
  const url =
    'https://' + projectId + '.' + host + '/v' + apiVersion +
    '/data/query/' + dataset + '?query=' + encodeURIComponent(query);

  // En el edge, deja que Cloudflare cachee la subrequest salvo que pidan fresco.
  const init = opts.fresh ? {} : { cf: { cacheTtl: 60, cacheEverything: true } };
  const token = env.SANITY_READ_TOKEN;
  if (token) init.headers = { Authorization: 'Bearer ' + token };

  const res = await fetch(url, init);
  if (!res.ok) throw new Error('Sanity ' + res.status);
  const data = await res.json();
  return data.result;
}

/* Catálogo normalizado (array de productos crudos de Sanity). Base compartida
   por getCatalog() (precios/stock) y /api/catalog (frontend). */
export async function fetchCatalog(env, opts = {}) {
  const result = await sanityQuery(env, CATALOG_GROQ, opts);
  return Array.isArray(result) ? result : [];
}
