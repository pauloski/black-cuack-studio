/* ============================================================================
   functions/familias/[[path]].js — Sirve la app de una edición en /familias/<id>/
   (y /familias/<id>/<grupo>/). Es la MISMA app que /familias/index.html, pero con
   el estado de la edición inyectado en el servidor:
     window.__FAM__ = { edition:{id,title,reviewUrl,courses,accessUntil}, authed, closed }
   La JS del cliente decide qué mostrar (acceso / galería / cerrado). El código de
   acceso nunca se inyecta; el contenido real solo llega vía /media (protegido).
   ============================================================================ */
import { resolveEditionFromParts, isOpen, cookieName, verifySession, parseCookies, publicEdition } from '../_lib/familias.js';

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const parts = url.pathname.replace(/^\/familias\/?/, '').split('/').filter(Boolean);

  // /familias/ (sin edición) lo sirve el index.html estático en modo genérico.
  if (!parts.length) return env.ASSETS.fetch(new URL('/familias/index.html', url.origin));

  const resolved = await resolveEditionFromParts(env, parts);
  if (!resolved) {
    // Puede ser un asset estático real bajo /familias/ (app.css, app.js, etc.).
    // El catch-all tiene prioridad sobre los assets en Pages, así que delegamos
    // explícitamente; si existe, lo servimos tal cual.
    const asset = await env.ASSETS.fetch(request);
    if (asset.status !== 404) return asset;
    // Ni edición ni asset: pantalla genérica, sin confirmar nada.
    return Response.redirect(url.origin + '/familias/', 302);
  }

  const { id, ed } = resolved;
  const closed = !isOpen(ed);
  const token = parseCookies(request)[cookieName(id)];
  const authed = !closed && await verifySession(env.COOKIE_SECRET, token, id);

  const state = { edition: publicEdition(id, ed), authed, closed };
  const script = `<script>window.__FAM__=${JSON.stringify(state).replace(/</g, '\\u003c')};</script>`;

  const shell = await env.ASSETS.fetch(new URL('/familias/index.html', url.origin));
  const res = new HTMLRewriter()
    .on('head', { element(el) { el.append(script, { html: true }); } })
    .transform(shell);

  const h = new Headers(res.headers);
  h.set('Content-Type', 'text/html; charset=utf-8');
  h.set('Cache-Control', 'no-store');
  h.set('X-Robots-Tag', 'noindex, nofollow');
  return new Response(res.body, { status: 200, headers: h });
}
