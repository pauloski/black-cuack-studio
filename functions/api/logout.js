/* ============================================================================
   POST /api/logout  — { edition }
   Cierra la sesión de una edición borrando su cookie firmada (Max-Age=0).
   ============================================================================ */
import { cookieName } from '../_lib/familias.js';

const json = (obj, status = 200, headers = {}) =>
  new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers } });

export async function onRequestPost(context) {
  const { request } = context;
  let body = {};
  try { body = await request.json(); } catch { /* cuerpo vacío o inválido: igual cerramos */ }
  const editionId = typeof body.edition === 'string' && body.edition ? body.edition : null;
  if (!editionId) return json({ ok: false, error: 'bad_request' }, 400);
  const name = cookieName(editionId);
  const cookie = `${name}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
  return json({ ok: true }, 200, { 'Set-Cookie': cookie });
}
