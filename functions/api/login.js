/* ============================================================================
   POST /api/login  — { edition?, code }
   - Valida el código por HMAC en tiempo constante.
   - Si trae `edition`, valida solo contra esa; si no, busca entre las activas.
   - Éxito → cookie firmada por edición (HttpOnly, Secure, SameSite=Lax, 30 días).
   - Rate limit: 10 intentos fallidos por IP por hora (KV RATE_LIMIT).
   El código JAMÁS se expone al cliente; aquí solo entra, nunca sale.
   ============================================================================ */
import {
  getEdition, listActiveEditions, isOpen, codeHashHex, timingSafeEqualHex,
  cookieName, signSession, clientIp, rateState, registerFail,
} from '../_lib/familias.js';

const json = (obj, status = 200, headers = {}) =>
  new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers } });

const THIRTY_DAYS = 30 * 24 * 3600;

export async function onRequestPost(context) {
  const { request, env } = context;
  if (!env.COOKIE_SECRET) return json({ ok: false, error: 'config' }, 500);

  const ip = clientIp(request);
  const rl = await rateState(env, ip);
  if (rl.blocked) {
    return json({ ok: false, error: 'blocked', message: 'Demasiados intentos. Espera un rato (hasta una hora) y vuelve a probar, o escríbenos a contacto@blackquack.cl.' }, 429);
  }

  let body;
  try { body = await request.json(); } catch { return json({ ok: false, error: 'bad_request' }, 400); }
  const code = typeof body.code === 'string' ? body.code : '';
  const editionId = typeof body.edition === 'string' && body.edition ? body.edition : null;
  if (!code) return json({ ok: false, error: 'empty', message: 'Escribe el código que te enviamos.' }, 400);

  const submitted = await codeHashHex(env.COOKIE_SECRET, code);

  // Candidatas a validar.
  let candidates;
  if (editionId) {
    const ed = await getEdition(env, editionId);
    candidates = ed ? [{ id: editionId, ...ed }] : [];
  } else {
    candidates = await listActiveEditions(env);
  }

  // Comparación en tiempo constante contra cada candidata activa+abierta.
  let matched = null;
  for (const ed of candidates) {
    if (!isOpen(ed)) continue;
    if (timingSafeEqualHex(submitted, ed.codeHash || '')) { matched = ed; break; }
  }

  if (!matched) {
    await registerFail(env, ip);
    // Mensaje neutro: no revela si la edición existe o está cerrada.
    return json({ ok: false, error: 'invalid', message: 'El código no es válido o el acceso ya cerró. Revísalo o escríbenos a contacto@blackquack.cl.' }, 401);
  }

  const exp = Math.floor(Date.now() / 1000) + THIRTY_DAYS;
  const token = await signSession(env.COOKIE_SECRET, matched.id, exp);
  const name = cookieName(matched.id);
  const cookie = `${name}=${token}; Path=/; Max-Age=${THIRTY_DAYS}; HttpOnly; Secure; SameSite=Lax`;

  return json({ ok: true, redirect: `/familias/${matched.id}/` }, 200, { 'Set-Cookie': cookie });
}
// (Pages responde 405 automáticamente a métodos != POST al exportar solo onRequestPost.)
