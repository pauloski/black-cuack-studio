/* BlackQuack — configuración pública del frontend.
   Se carga ANTES de api.js y bq-v5.js.

   El catálogo y la config del widget se leen desde el backend (/api/catalog y
   /api/whatsapp-config, que a su vez leen de Sanity). Los secretos reales (Flow
   secretKey, token de lectura de Sanity) viven en el backend, NUNCA en esta capa. */
window.BQ_CONFIG = {
  /* Interruptor de tienda. En false se oculta TODO lo comercial del sitio:
     link "Tienda" (nav + footer), botones de carrito y búsqueda, la página
     tienda.html, los banners de tienda en la landing y los carruseles de
     productos (home + "También te puede gustar" en la ficha). Para reactivar
     la tienda: cambiar a true (o eliminar esta línea). */
  STORE_ENABLED: false,

  /* Marca (FRONTEND). Fuente de verdad de los valores de marca que consume el JS
     del navegador. Para un fork "llave en mano": cambiar estos valores aquí.
     NOTA (cero build step): el texto ESTÁTICO del HTML (títulos <title>, footer,
     copy) no se lee desde aquí — se ajusta con un find/replace al forkear. Los
     colores viven en css/bq-v5.css (:root); el prefijo de orden y lo del backend,
     en functions/_lib/brand.js. Mantener los tres alineados. */
  BRAND: {
    name: 'BlackQuack',
    tagline: 'Make some Quack',
    email: 'hola@blackquack.cl',
    orderPrefix: 'BQ-',   // debe coincidir con functions/_lib/brand.js
    socials: {
      instagram: '',
      tiktok: '',
      facebook: ''
    }
  }
};
