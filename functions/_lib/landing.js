/* Lectura de landings desde Sanity (dataset público → sin token) + helpers de
   imagen. Lo usa el render del servidor en functions/l/[slug].js.

   El vínculo al taller es por ID de texto (los talleres viven en D1); el snapshot
   en vivo (cupos, fechas) lo entrega eventoSnapshot() de _lib/pagos.js. */

import { sanityQuery } from './sanity.js';

/* GROQ de una landing por slug (solo si está publicada). slug se valida antes
   de inyectarlo (solo [a-z0-9-]), así que es seguro interpolar. */
export function landingGroq(slug) {
  return (
    '*[_type=="landingPage" && slug.current=="' + slug + '" && activa==true][0]{' +
    'titulo,"slug":slug.current,tipo,tallerId,' +
    'heroTitulo,heroBajada,heroCta,"heroImagen":heroImagen.asset->url,' +
    'mostrarContador,mostrarDetalles,' +
    'mostrarBeneficios,beneficiosTitulo,beneficios[]{titulo,texto},' +
    'mostrarGaleria,galeriaTitulo,"galeria":galeria[].asset->url,' +
    'mostrarTestimonios,' +
    'mostrarFaq,faqTitulo,faq[]{pregunta,respuesta},' +
    'mostrarAbout,aboutTitulo,aboutTexto,"aboutImagen":aboutImagen.asset->url,' +
    '"producto":producto->{"id":sku,title,description,price,stock,"image_url":image.asset->url,digital}' +
    '}'
  );
}

export async function getLanding(env, slug, opts = {}) {
  return sanityQuery(env, landingGroq(slug), opts);
}

/* URL de imagen de Sanity con tamaño/calidad. Devuelve '' si no hay. */
export function img(url, w, h) {
  if (!url) return '';
  const sep = url.includes('?') ? '&' : '?';
  let q = 'w=' + (w || 1600) + '&q=80&auto=format';
  if (h) q += '&h=' + h + '&fit=crop';
  else q += '&fit=max';
  return url + sep + q;
}

export const SLUG_RE = /^[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?$/;
