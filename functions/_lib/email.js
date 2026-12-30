/* Correos transaccionales. Proveedor: Resend (si RESEND_API_KEY) o Cloudflare
   Email Sending REST (si EMAIL_API_TOKEN).

   SEGURO ANTE FALTA DE CONFIG: si no hay proveedor, sendEmail NO envía y
   devuelve { skipped:true } sin lanzar. Así el webhook de pago nunca falla por
   culpa del correo.
   Config opcional: EMAIL_FROM, EMAIL_REPLY_TO, CF_ACCOUNT_ID, SITE_ORIGIN. */

import { signingSecret, signAccessToken } from './digital.js';

const DEFAULT_ACCOUNT = '0be2679115fbb314d2d441c78afe0505'; // no es secreto
const DEFAULT_FROM = 'BlackQuack <pedidos@blackquack.cl>';
const DEFAULT_REPLY_TO = 'contacto@blackquack.cl';
const DEFAULT_ORIGIN = 'https://blackquack.cl';

// Paleta BlackQuack (coincide con la tienda): naranjo marca + gris oscuro logo.
const BRAND = '#F39200';
const INK = '#1b1b19';

const sendUrl = (account) =>
  'https://api.cloudflare.com/client/v4/accounts/' + account + '/email/sending/send';

export function emailConfigured(env) {
  return !!(env && (env.RESEND_API_KEY || env.EMAIL_API_TOKEN));
}

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

// Pesos chilenos con separador de miles: 12990 -> $12.990
function clp(n) {
  return '$' + String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/* Envía un correo con el proveedor configurado (Resend preferido, luego
   Cloudflare). Devuelve { ok } | { ok:false, skipped } | { ok:false, error }. */
export async function sendEmail(env, { to, subject, html, text, replyTo }) {
  if (!to || !subject) return { ok: false, error: 'faltan to/subject' };
  const from = env.EMAIL_FROM || DEFAULT_FROM;
  const replyto = replyTo || env.EMAIL_REPLY_TO || DEFAULT_REPLY_TO;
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
   Lleva la marca, el comprobante de la compra y un botón al seguimiento, donde
   el comprador ve y baja sus archivos (72 h / 5 descargas). `order` es el
   registro de la orden en KV. */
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

  // Fecha de compra (el correo se envía al acreditarse el pago).
  let fecha;
  try {
    fecha = new Intl.DateTimeFormat('es-CL', {
      day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit', timeZone: 'America/Santiago',
    }).format(new Date());
  } catch (_) { fecha = new Date().toISOString().slice(0, 16).replace('T', ' '); }

  const lines = Array.isArray(order.lines) ? order.lines : [];
  const digitalLines = lines.filter((l) => l && l.digital);
  const lineName = (l) =>
    (l.product_title || l.id || 'Producto') + (l.variant_label ? ' (' + l.variant_label + ')' : '');

  const total = order.amount != null
    ? order.amount
    : lines.reduce((a, l) => a + (Number(l.line_total) || 0), 0);

  // Filas del comprobante (todas las líneas compradas).
  const rowsHtml = lines.map((l) =>
    '<tr>' +
    '<td style="padding:9px 0;border-bottom:1px solid #ebebe6;font-size:14px;color:#2b2b28">' +
      esc(lineName(l)) + (l.qty > 1 ? ' <span style="color:#9a9a94">×' + esc(l.qty) + '</span>' : '') +
    '</td>' +
    '<td align="right" style="padding:9px 0;border-bottom:1px solid #ebebe6;font-size:14px;color:#2b2b28;white-space:nowrap">' +
      esc(clp(l.line_total)) +
    '</td></tr>'
  ).join('');

  // Lista de archivos descargables.
  const dlHtml = digitalLines.map((l) => '<li style="margin:3px 0">' + esc(lineName(l)) + '</li>').join('');

  const itemsTxt = lines.map((l) => '• ' + lineName(l) + '  ' + clp(l.line_total)).join('\n');
  const dlTxt = digitalLines.map((l) => '• ' + lineName(l)).join('\n');

  const subject = 'Tu descarga de BlackQuack está lista 🦆 (orden ' + code + ')';

  const html =
`<!doctype html><html lang="es"><body style="margin:0;padding:0;background:#f0f0ee;font-family:-apple-system,'Segoe UI',Arial,Helvetica,sans-serif;color:#2b2b28">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0">Tu pago fue aprobado — descarga tus archivos (72 h / 5 descargas).</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f0f0ee;padding:28px 12px">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:18px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,.06)">
        <tr><td align="center" style="padding:26px 28px 22px;border-bottom:3px solid ${BRAND}">
          <img src="${esc(logo)}" alt="BlackQuack" width="190" style="width:190px;max-width:70%;height:auto;display:block;border:0">
        </td></tr>
        <tr><td style="padding:30px 32px 2px">
          <h1 style="margin:0 0 8px;font-size:23px;line-height:1.2;color:${INK}">¡Gracias por tu compra! 🎉</h1>
          <p style="margin:0;color:#6b6b66;font-size:15px;line-height:1.5">Tu pago fue aprobado y tus archivos digitales ya están disponibles para descargar.</p>
        </td></tr>
        <tr><td style="padding:24px 32px 4px">
          <a href="${esc(link)}" style="display:block;background:${BRAND};color:#ffffff;text-decoration:none;font-weight:800;font-size:16px;text-align:center;padding:16px 20px;border-radius:12px;letter-spacing:.2px">⬇&nbsp;&nbsp;Ver y descargar mis archivos</a>
          <p style="margin:12px 2px 0;font-size:12.5px;color:#8a8a84;line-height:1.6;text-align:center">Se abre <b>directo</b>, sin contraseñas. Disponible por <b>72 horas</b> · hasta <b>5 descargas</b> por archivo.</p>
        </td></tr>
        <tr><td style="padding:22px 32px 0">
          <p style="margin:0 0 6px;font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#a0a09a;font-weight:700">Tus archivos</p>
          <ul style="margin:0;padding-left:20px;font-size:14.5px;color:#2b2b28;line-height:1.5">${dlHtml}</ul>
        </td></tr>
        <tr><td style="padding:24px 32px 4px">
          <div style="background:#f7f7f3;border:1px solid #ecece7;border-radius:14px;padding:18px 20px">
            <p style="margin:0 0 8px;font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#a0a09a;font-weight:700">Comprobante</p>
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
              ${rowsHtml}
              <tr>
                <td style="padding:12px 0 2px;font-size:15px;font-weight:800;color:${INK}">Total</td>
                <td align="right" style="padding:12px 0 2px;font-size:15px;font-weight:800;color:${INK}">${esc(clp(total))}</td>
              </tr>
            </table>
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:12px;border-top:1px dashed #dcdcd4">
              <tr><td style="padding:9px 0 3px;font-size:12.5px;color:#8a8a84">N° de orden</td><td align="right" style="padding:9px 0 3px;font-size:12.5px;color:#2b2b28;font-weight:600">${esc(code)}</td></tr>
              <tr><td style="padding:3px 0;font-size:12.5px;color:#8a8a84">Fecha</td><td align="right" style="padding:3px 0;font-size:12.5px;color:#2b2b28;font-weight:600">${esc(fecha)}</td></tr>
              <tr><td style="padding:3px 0;font-size:12.5px;color:#8a8a84">Medio de pago</td><td align="right" style="padding:3px 0;font-size:12.5px;color:#2b2b28;font-weight:600">Flow</td></tr>
            </table>
          </div>
        </td></tr>
        <tr><td style="padding:22px 32px 30px">
          <p style="margin:0;font-size:13px;color:#8a8a84;line-height:1.6">¿Algún problema con tu descarga? Responde este correo o escríbenos a <a href="mailto:${esc(DEFAULT_REPLY_TO)}" style="color:${BRAND};font-weight:600;text-decoration:none">${esc(DEFAULT_REPLY_TO)}</a> y te ayudamos.</p>
        </td></tr>
      </table>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin-top:16px">
        <tr><td align="center" style="padding:0 20px">
          <p style="margin:0 0 3px;font-size:13px;color:#8a8a84;font-weight:700">BlackQuack · Animation Studio</p>
          <p style="margin:0;font-size:11px;color:#b6b6b0;line-height:1.5">Recibiste este correo porque realizaste una compra en blackquack.cl</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`;

  const text =
`¡Gracias por tu compra!

Tu pago fue aprobado y tus archivos digitales ya están disponibles.

Ver y descargar (abre directo, sin contraseñas):
${link}

Disponible por 72 horas · hasta 5 descargas por archivo.

TUS ARCHIVOS
${dlTxt}

COMPROBANTE
${itemsTxt}
Total: ${clp(total)}
N° de orden: ${code}
Fecha: ${fecha}
Medio de pago: Flow

¿Problemas con tu descarga? Escríbenos a ${DEFAULT_REPLY_TO}

— BlackQuack · Animation Studio`;

  return sendEmail(env, { to, subject, html, text, replyTo: env.EMAIL_REPLY_TO || DEFAULT_REPLY_TO });
}
