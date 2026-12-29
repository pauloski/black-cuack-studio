/* ============================================================================
   functions/_lib/digital.js — Productos digitales: titularidad (entitlement) y
   links de descarga firmados.

   Modelo (entrega 100% web, sin email):
   - Al confirmarse el pago (flow/confirm), por cada línea digital se crea un
     entitlement en KV (ORDERS_KV) con prefijo `ent:<orden>:<productId>`:
       { order, productId, title, email, r2Key, filename, exp, max, used }
   - El comprador revela/descarga desde /gracias o la página de seguimiento
     probando **email + nº de orden** (dos factores). No se manda ningún correo.
   - La descarga real usa un **token firmado HMAC** de vida corta en la URL; el
     archivo se transmite desde el bucket R2 privado PRODUCTS_BUCKET.

   Reglas anti-abuso:
   - Caducidad 72 h desde el pago; tope de 5 "entregas" (cada click de descargar
     consume una). Range requests del mismo token NO consumen cupo.
   - El cupo se cuenta al emitir el token (grant), no al transmitir bytes.

   Firma: reusa los helpers HMAC de familias. Secreto = DOWNLOAD_SECRET, con
   respaldo a COOKIE_SECRET (ya presente en el proyecto Pages). Falla cerrado si
   no hay ninguno.
   ============================================================================ */

import { hmacHex, timingSafeEqualHex } from './familias.js';

export const DIGITAL = Object.freeze({
  EXPIRY_HOURS: 72,     // ventana de descarga desde el pago
  MAX_DOWNLOADS: 5,     // "entregas" (grants) por producto y orden
  TOKEN_TTL_SEC: 900,   // vida del token de URL (15 min para iniciar la bajada)
  KV_GRACE_SEC: 7 * 24 * 60 * 60, // margen de TTL en KV tras caducar (limpieza)
});

// Secreto de firma de los tokens de descarga. Nunca se expone al browser.
export function signingSecret(env) {
  return env.DOWNLOAD_SECRET || env.COOKIE_SECRET || '';
}

const nowSec = () => Math.floor(Date.now() / 1000);
const entKey = (order, productId) => 'ent:' + order + ':' + productId;

// --- base64url sin dependencias (payload del token) ---
function b64urlEncode(str) {
  return btoa(unescape(encodeURIComponent(str))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64urlDecode(str) {
  str = str.replace(/-/g, '+').replace(/_/g, '/');
  while (str.length % 4) str += '=';
  return decodeURIComponent(escape(atob(str)));
}

/* Firma un token de descarga. payload = { o: orden, p: productId, exp: epochSeg }.
   Formato: b64url(JSON) + "." + HMAC-hex. */
export async function signDownloadToken(secret, { order, productId, exp }) {
  const payload = b64urlEncode(JSON.stringify({ o: order, p: productId, exp }));
  const sig = await hmacHex(secret, payload);
  return payload + '.' + sig;
}

/* Verifica un token. Devuelve { order, productId, exp } o null (firma/exp malas). */
export async function verifyDownloadToken(secret, token) {
  if (!secret || !token || token.indexOf('.') < 0) return null;
  const [payload, sig] = token.split('.');
  const expected = await hmacHex(secret, payload);
  if (!timingSafeEqualHex(sig, expected)) return null;
  let data;
  try { data = JSON.parse(b64urlDecode(payload)); } catch { return null; }
  if (!data || !data.o || !data.p || !data.exp) return null;
  if (data.exp < nowSec()) return null;
  return { order: String(data.o), productId: String(data.p), exp: data.exp };
}

/* Token de ACCESO (link mágico del correo): autoriza ver/descargar TODA la orden
   sin reingresar el email, porque recibir el correo ya prueba la posesión del
   buzón. payload = { o: orden, exp }. Firmado igual que el de descarga. */
export async function signAccessToken(secret, { order, exp }) {
  const payload = b64urlEncode(JSON.stringify({ o: order, exp }));
  const sig = await hmacHex(secret, payload);
  return payload + '.' + sig;
}
export async function verifyAccessToken(secret, token) {
  if (!secret || !token || token.indexOf('.') < 0) return null;
  const [payload, sig] = token.split('.');
  const expected = await hmacHex(secret, payload);
  if (!timingSafeEqualHex(sig, expected)) return null;
  let data;
  try { data = JSON.parse(b64urlDecode(payload)); } catch { return null; }
  if (!data || !data.o || !data.exp) return null;
  if (data.exp < nowSec()) return null;
  return { order: String(data.o) };
}

// Nombre de descarga seguro para la cabecera Content-Disposition.
function safeFilename(name, fallback) {
  const n = String(name || '').trim() || fallback || 'descarga';
  return n.replace(/[\r\n"\\]/g, '').slice(0, 180);
}

/* Crea los entitlements de una orden PAGADA (idempotente: si ya existen, los
   deja tal cual, para no reiniciar `used` ni extender `exp` cuando Flow reintenta
   el webhook). Devuelve cuántos entitlements digitales tiene la orden. */
export async function createEntitlements(env, order) {
  const lines = Array.isArray(order?.lines) ? order.lines : [];
  const digitalLines = lines.filter((l) => l && l.digital && l.digital_key);
  if (!digitalLines.length || !env.ORDERS_KV) return 0;

  const exp = nowSec() + DIGITAL.EXPIRY_HOURS * 3600;
  const ttl = DIGITAL.EXPIRY_HOURS * 3600 + DIGITAL.KV_GRACE_SEC;

  // Deduplica por productId (un producto digital = una descarga aunque qty>1).
  const seen = new Set();
  for (const l of digitalLines) {
    if (seen.has(l.id)) continue;
    seen.add(l.id);

    const k = entKey(order.commerceOrder, l.id);
    const existing = await env.ORDERS_KV.get(k, 'json');
    if (existing) continue; // idempotente

    await env.ORDERS_KV.put(
      k,
      JSON.stringify({
        order: order.commerceOrder,
        productId: l.id,
        title: l.product_title || l.id,
        email: order.email || '',
        r2Key: l.digital_key,
        filename: safeFilename(l.digital_filename, (l.digital_key.split('/').pop() || l.id)),
        exp,
        max: DIGITAL.MAX_DOWNLOADS,
        used: 0,
        created: new Date().toISOString(),
      }),
      { expirationTtl: ttl }
    );
  }
  return seen.size;
}

// ¿Hay al menos un entitlement digital para esta orden? (barato, sin email)
export async function orderHasDigital(env, commerceOrder, lines) {
  const arr = Array.isArray(lines) ? lines : [];
  return arr.some((l) => l && l.digital);
}

/* Lista las descargas disponibles para una orden, verificando el email del
   comprador (comparación normalizada). No consume cupo. Devuelve:
   { ok, items: [{ productId, title, filename, remaining, expiresAt, available }] }
   o { ok:false, error } si el email no coincide o no hay nada. */
export async function listDownloads(env, order, email) {
  if (!env.ORDERS_KV) return { ok: false, error: 'No disponible.' };
  const wanted = String(email || '').trim().toLowerCase();
  const lines = Array.isArray(order?.lines) ? order.lines : [];
  const ids = [...new Set(lines.filter((l) => l && l.digital).map((l) => l.id))];
  if (!ids.length) return { ok: false, error: 'Esta orden no tiene productos digitales.' };

  // Email debe coincidir con el de la orden (segundo factor).
  if (!wanted || wanted !== String(order.email || '').trim().toLowerCase()) {
    return { ok: false, error: 'El email no coincide con el de esta orden.' };
  }

  const items = [];
  for (const id of ids) {
    const ent = await env.ORDERS_KV.get(entKey(order.commerceOrder, id), 'json');
    if (!ent) continue;
    const expired = ent.exp < nowSec();
    const remaining = Math.max(0, (ent.max || 0) - (ent.used || 0));
    items.push({
      productId: id,
      title: ent.title || id,
      filename: ent.filename || 'descarga',
      remaining,
      used: ent.used || 0,
      max: ent.max || 0,
      expiresAt: new Date(ent.exp * 1000).toISOString(),
      available: !expired && remaining > 0,
    });
  }
  if (!items.length) return { ok: false, error: 'Las descargas aún no están listas o caducaron.' };
  return { ok: true, items };
}

/* Emite un link de descarga firmado para un producto de la orden (consume 1 cupo).
   Verifica email + estado del entitlement. Devuelve { ok, url, filename, title }
   o { ok:false, error }. */
export async function grantDownload(env, order, email, productId, origin) {
  if (!env.ORDERS_KV) return { ok: false, error: 'No disponible.' };
  const wanted = String(email || '').trim().toLowerCase();
  if (!wanted || wanted !== String(order.email || '').trim().toLowerCase()) {
    return { ok: false, error: 'El email no coincide con el de esta orden.' };
  }

  const k = entKey(order.commerceOrder, productId);
  const ent = await env.ORDERS_KV.get(k, 'json');
  if (!ent) return { ok: false, error: 'No encontramos esa descarga.' };
  if (ent.exp < nowSec()) return { ok: false, error: 'El plazo de descarga de este producto caducó.' };
  if ((ent.used || 0) >= (ent.max || 0)) {
    return { ok: false, error: 'Alcanzaste el máximo de descargas de este producto.' };
  }

  const secret = signingSecret(env);
  if (!secret) {
    console.error('[digital] falta DOWNLOAD_SECRET/COOKIE_SECRET: no se puede firmar la descarga.');
    return { ok: false, error: 'Descarga no disponible por configuración.' };
  }

  /* Consume cupo ANTES de entregar el token (KV no es atómico; para un tope
     anti-abuso de 5 es aceptable). TTL se recalcula a lo que queda de ventana. */
  const ttl = Math.max(60, ent.exp - nowSec() + DIGITAL.KV_GRACE_SEC);
  const updated = { ...ent, used: (ent.used || 0) + 1, last_grant: new Date().toISOString() };
  await env.ORDERS_KV.put(k, JSON.stringify(updated), { expirationTtl: ttl });

  // Token de URL de vida corta, acotado a lo que reste de la ventana de 72 h.
  const exp = Math.min(nowSec() + DIGITAL.TOKEN_TTL_SEC, ent.exp);
  const token = await signDownloadToken(secret, { order: order.commerceOrder, productId, exp });
  const base = origin || '';
  return {
    ok: true,
    url: base + '/api/download/file?t=' + encodeURIComponent(token),
    filename: ent.filename || 'descarga',
    title: ent.title || productId,
    remaining: Math.max(0, (updated.max || 0) - updated.used),
  };
}

/* Carga el entitlement referido por un token verificado (para el stream del
   archivo). Devuelve el registro KV o null. */
export async function entitlementForToken(env, order, productId) {
  if (!env.ORDERS_KV) return null;
  return env.ORDERS_KV.get(entKey(order, productId), 'json');
}
