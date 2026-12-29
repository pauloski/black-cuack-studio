/* Correos transaccionales vía Cloudflare Email Sending (REST API).
   Docs: https://developers.cloudflare.com/email-service/api/send-emails/rest-api/

   SEGURO ANTE FALTA DE CONFIG: si no hay EMAIL_API_TOKEN, sendEmail NO envía y
   devuelve { skipped:true } sin lanzar. Así el webhook de pago nunca falla por
   culpa del correo. Requisitos para que envíe de verdad:
     - Dominio onboardeado en Email Sending (DNS cf-bounce/DKIM/SPF).
     - Plan Workers Paid (el tier gratis solo envía a direcciones verificadas).
     - Secret EMAIL_API_TOKEN (permiso "Email Sending: Edit") en Pages.
   Proveedor: Resend (si hay RESEND_API_KEY) o Cloudflare (si hay EMAIL_API_TOKEN).
   Config opcional: EMAIL_FROM, EMAIL_REPLY_TO, CF_ACCOUNT_ID, SITE_ORIGIN. */

import { signingSecret, signAccessToken } from './digital.js';

const DEFAULT_ACCOUNT = '0be2679115fbb314d2d441c78afe0505'; // no es secreto
const DEFAULT_FROM = 'BlackQuack <pedidos@blackquack.cl>';
const DEFAULT_ORIGIN = 'https://blackquack.cl';

const sendUrl = (account) =>
  'https://api.cloudflare.com/client/v4/accounts/' + account + '/email/sending/send';

export function emailConfigured(env) {
  return !!(env && (env.RESEND_API_KEY || env.EMAIL_API_TOKEN));
}

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

/* Envía un correo con el proveedor configurado (Resend preferido, luego
   Cloudflare). Devuelve { ok } | { ok:false, skipped } | { ok:false, error }. */
export async function sendEmail(env, { to, subject, html, text, replyTo }) {
  if (!to || !subject) return { ok: false, error: 'faltan to/subject' };
  const from = env.EMAIL_FROM || DEFAULT_FROM;
  const replyto = replyTo || env.EMAIL_REPLY_TO || '';
  text = text || html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

  if (env.RESEND_API_KEY) return sendViaResend(env, { to, from, subject, html, text, replyto });
  if (env.EMAIL_API_TOKEN) return sendViaCloudflare(env, { to, from, subject, html, text, replyto });
  return { ok: false, skipped: true, reason: 'sin proveedor de email (RESEND_API_KEY/EMAIL_API_TOKEN)' };
}

/* Resend — https://resend.com/docs/api-reference/emails/send-email */
async function sendViaResend(env, { to, from, subject, html, text, replyto }) {
  const body = { from, to: Array.isArray(to) ? to : [to], subject, html, text };
  if (replyto) body.reply_to = replyto;
  let res, data;
  try {
    res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + env.RESEND_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    data = await res.json().catch(() => null);
  } catch (e) {
    console.error('[email] resend red', e.message);
    return { ok: false, error: e.message };
  }
  if (!res.ok || !data || data.error || !data.id) {
    const err = data && data.error ? JSON.stringify(data.error) : 'HTTP ' + res.status;
    console.error('[email] resend fallo a', to, err);
    return { ok: false, error: err, status: res.status };
  }
  return { ok: true, result: { id: data.id } };
}

/* Cloudflare Email Sending (REST) — requiere Workers Paid para enviar a cualquiera. */
async function sendViaCloudflare(env, { to, from, subject, html, text, replyto }) {
  const account = env.CF_ACCOUNT_ID || DEFAULT_ACCOUNT;
  const body = { to, from, subject, html, text };
  if (replyto) body.reply_to = replyto;
  let res, data;
  try {
    res = await fetch(sendUrl(account), {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + env.EMAIL_API_TOKEN, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    data = await res.json().catch(() => null);
  } catch (e) {
    console.error('[email] cf red', e.message);
    return { ok: false, error: e.message };
  }
  if (!res.ok || !data || data.success === false) {
    const err = data && data.errors ? JSON.stringify(data.errors) : 'HTTP ' + res.status;
    console.error('[email] cf fallo a', to, err);
    return { ok: false, error: err, status: res.status };
  }
  return { ok: true, result: data.result };
}

/* Correo de descarga digital: se dispara al acreditarse el pago (confirm.js).
   Lleva el detalle y un botón al seguimiento, donde el comprador ve y baja sus
   archivos (72 h / 5 descargas). `order` es el registro de la orden en KV. */
export async function sendDownloadEmail(env, order, origin) {
  const to = String(order?.email || '').trim();
  if (!to) return { ok: false, skipped: true, reason: 'orden sin email' };

  const code = String(order.commerceOrder || '');
  const base = String(origin || env.SITE_ORIGIN || DEFAULT_ORIGIN).replace(/\/$/, '');
  // Link mágico: token de acceso de 72 h → abre las descargas sin reingresar email.
  let k = '';
  const secret = signingSecret(env);
  if (secret) {
    const exp = Math.floor(Date.now() / 1000) + 72 * 3600;
    k = '&k=' + encodeURIComponent(await signAccessToken(secret, { order: code, exp }));
  }
  const link = base + '/seguimiento?order=' + encodeURIComponent(code) + k;
  const logo = base + '/images/logo2.png';

  const digitalLines = (order.lines || []).filter((l) => l && l.digital);
  const names = digitalLines.map((l) => l.title || l.id);
  const itemsHtml = names.map((n) => '<li style="margin:2px 0">' + esc(n) + '</li>').join('');
  const itemsTxt = names.map((n) => '• ' + n).join('\n');

  const subject = 'Tu descarga de BlackQuack está lista 🦆 (orden ' + code + ')';

  const html =
`<!doctype html><html lang="es"><body style="margin:0;background:#f4f4f4;font-family:Arial,Helvetica,sans-serif;color:#1a1a1a">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f4;padding:24px 0">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fff;border-radius:16px;overflow:hidden">
        <tr><td style="background:#f2a71b;padding:22px 28px">
          <img src="${esc(logo)}" alt="BlackQuack" height="34" style="height:34px;display:block">
        </td></tr>
        <tr><td style="padding:28px">
          <h1 style="margin:0 0 6px;font-size:22px">¡Gracias por tu compra! 🎉</h1>
          <p style="margin:0 0 18px;color:#555;font-size:15px">Tu pago fue aprobado y tus archivos digitales ya están disponibles.</p>
          <p style="margin:0 0 6px;font-size:13px;color:#888">Orden</p>
          <p style="margin:0 0 18px;font-size:18px;font-weight:700;letter-spacing:.5px">${esc(code)}</p>
          <p style="margin:0 0 6px;font-size:14px;font-weight:700">Tus archivos</p>
          <ul style="margin:0 0 22px;padding-left:20px;font-size:14px;color:#333">${itemsHtml}</ul>
          <a href="${esc(link)}" style="display:inline-block;background:#f2a71b;color:#111;text-decoration:none;font-weight:700;font-size:15px;padding:14px 26px;border-radius:10px">⬇ Ver y descargar mis archivos</a>
          <p style="margin:18px 0 0;font-size:13px;color:#777;line-height:1.6">Al abrir el botón verás tus descargas <b>directamente</b> (sin contraseñas). El acceso está disponible por <b>72 horas</b> y permite hasta <b>5 descargas</b> por archivo.</p>
        </td></tr>
        <tr><td style="padding:18px 28px;border-top:1px solid #eee;font-size:12px;color:#999">
          ¿Problemas con tu descarga? Responde este correo y te ayudamos. — BlackQuack
        </td></tr>
      </table>
      <p style="max-width:560px;margin:14px auto 0;font-size:11px;color:#bbb;text-align:center">Recibiste este correo porque realizaste una compra en blackquack.cl</p>
    </td></tr>
  </table>
</body></html>`;

  const text =
`¡Gracias por tu compra!

Tu pago fue aprobado y tus archivos digitales están disponibles.

Orden: ${code}
Archivos:
${itemsTxt}

Ver y descargar (abre directo, sin contraseñas): ${link}

El acceso dura 72 horas y permite hasta 5 descargas por archivo.

— BlackQuack`;

  return sendEmail(env, { to, subject, html, text });
}
