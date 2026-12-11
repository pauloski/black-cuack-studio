/* ============================================================================
   functions/familias/_middleware.js — Asegura noindex/no-store en TODO /familias
   (estático o dinámico). El gateo de acceso se hace en [[path]].js, que puede
   mostrar la pantalla de acceso en la misma URL sin perder la edición.
   ============================================================================ */
export async function onRequest(context) {
  const response = await context.next();
  const h = new Headers(response.headers);
  h.set('X-Robots-Tag', 'noindex, nofollow');
  if (!h.has('Cache-Control')) h.set('Cache-Control', 'no-store');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers: h });
}
