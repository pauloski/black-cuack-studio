/* BlackQuack — capa de datos del catálogo (Sanity vía /api/catalog).
   Requiere js/config.js cargado antes. Expone window.fetchProducts().

   /api/catalog (Function cacheada en el edge) ya entrega los productos
   normalizados desde Sanity: imágenes resueltas, variantes planas y los
   `details` convertidos a HTML. Acá solo añadimos los parámetros de tamaño a
   las imágenes (Sanity Image API). */
(function () {
  'use strict';

  /* Sanity Image API: misma gramática que usábamos en Contentful (w, h, fit, fm, q).
     Los originales son grandes; se redimensionan en la CDN de Sanity. */
  var IMG = { main: 'w=1200&h=1200&fit=crop&fm=webp&q=80', view: 'w=900&fm=webp&q=75' };

  function withParams(url, params) {
    if (!url) return null;
    return url + (url.indexOf('?') === -1 ? '?' : '&') + params;
  }

  async function fetchProducts() {
    // Lee desde nuestra Function cacheada en el edge (/api/catalog), que a su vez
    // lee de la CDN de Sanity: ~1 lectura por minuto por colo en vez de 1 por visita.
    var res = await fetch('/api/catalog');
    if (!res.ok) {
      var detail = await res.text().catch(function () { return ''; });
      throw new Error('Catálogo ' + res.status + ': ' + detail.slice(0, 200));
    }

    var data = await res.json();
    var list = (data && data.products) || [];
    return list.map(function (p) {
      return Object.assign({}, p, {
        image_url: withParams(p.image_url, IMG.main),
        image_views: (p.image_views || [])
          .map(function (u) { return withParams(u, IMG.view); })
          .filter(Boolean)
      });
    });
  }

  window.fetchProducts = fetchProducts;
})();
