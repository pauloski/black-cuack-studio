/* ============================================================================
   functions/media/_middleware.js — Portero de /media/<edición>/...
   - Solo gatea rutas que pertenecen a una edición (están en KV EDITIONS).
   - Deja pasar sin tocar cualquier otro /media/* (ej. los loops del flipbook).
   - Sin cookie válida de ESA edición → 401. Edición cerrada → 403.
   ============================================================================ */
import {
  resolveEditionFromParts, isOpen, cookieName, verifySession, parseCookies, safeRest,
} from '../_lib/familias.js';

const deny = (status, msg) =>
  new Response(JSON.stringify({ ok: false, error: status === 401 ? 'unauth' : 'closed', message: msg }), {
    status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow' },
  });

export async function onRequest(context) {
  const { request, env, next } = context;
  const url = new URL(request.url);
  const parts = url.pathname.replace(/^\/media\/?/, '').split('/').filter(Boolean);

  // ¿Pertenece a una edición? Si no, no es asunto de este portero.
  const resolved = await resolveEditionFromParts(env, parts);
  if (!resolved) return next();

  if (!safeRest(resolved.rest)) return deny(401, 'Ruta no válida.');

  if (!isOpen(resolved.ed)) {
    return deny(403, 'Este espacio ya cerró, escríbenos a contacto@blackquack.cl.');
  }

  const token = parseCookies(request)[cookieName(resolved.id)];
  if (!(await verifySession(env.COOKIE_SECRET, token, resolved.id))) {
    return deny(401, 'Necesitas ingresar el código para ver este material.');
  }

  return next();
}
