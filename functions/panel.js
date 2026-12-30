/* /panel — Panel de accesos PRIVADO, protegido por contraseña del lado servidor.
   La clave es la misma de administrador (env.ADMIN_RESYNC_SECRET), la que usas
   en /animakids/admin-pagos. Los enlaces NO se renderizan hasta autenticarte.

   GET  /panel  → si la cookie es válida, muestra el panel; si no, el login.
   POST /panel  → valida la clave, setea cookie firmada (HMAC) y redirige.

   La cookie es HttpOnly + Secure + SameSite=Lax, firmada con el secreto (no se
   puede falsificar sin conocerlo). Sin ADMIN_RESYNC_SECRET → 503. */

import { signLink, verifyLink } from './_lib/pagos.js';

const COOKIE = 'bq_panel';
const MAX_AGE = 60 * 60 * 24 * 30; // 30 días

function parseCookies(req) {
  const h = req.headers.get('Cookie') || '';
  const out = {};
  h.split(';').forEach((p) => {
    const i = p.indexOf('=');
    if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return out;
}

function html(body, status) {
  return new Response(body, {
    status: status || 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' },
  });
}

export async function onRequest({ request, env }) {
  const secret = env.ADMIN_RESYNC_SECRET;
  if (!secret) return html(shell('<p class="msg">Panel no configurado.</p>', 'Panel'), 503);

  const cookies = parseCookies(request);
  const authed = cookies[COOKIE] && (await verifyLink(secret, cookies[COOKIE])) === 'panel';

  if (request.method === 'POST') {
    let pass = '';
    try {
      const ct = request.headers.get('Content-Type') || '';
      if (ct.includes('application/x-www-form-urlencoded')) {
        const form = await request.formData();
        pass = String(form.get('password') || '');
      } else {
        const b = await request.json();
        pass = String(b.password || '');
      }
    } catch { /* noop */ }

    if (pass && safeEq(pass, secret)) {
      const token = await signLink(secret, 'panel');
      return new Response(null, {
        status: 303,
        headers: {
          Location: '/panel',
          'Set-Cookie': `${COOKIE}=${token}; Path=/panel; Max-Age=${MAX_AGE}; HttpOnly; Secure; SameSite=Lax`,
          'Cache-Control': 'no-store',
        },
      });
    }
    return html(loginPage('Clave incorrecta. Inténtalo de nuevo.'), 401);
  }

  if (request.method !== 'GET') return html(loginPage(''), 405);

  // Permite cerrar sesión con /panel?logout
  if (new URL(request.url).searchParams.has('logout')) {
    return new Response(null, {
      status: 303,
      headers: {
        Location: '/panel',
        'Set-Cookie': `${COOKIE}=; Path=/panel; Max-Age=0; HttpOnly; Secure; SameSite=Lax`,
        'Cache-Control': 'no-store',
      },
    });
  }

  return html(authed ? panelPage() : loginPage(''));
}

// Comparación de longitud constante para la clave.
function safeEq(a, b) {
  a = String(a); b = String(b);
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

const CSS = `
:root{--orange:#F39200;--orange-d:#d97e00;--yellow:#DEC520;--ink:#191919;--muted:#6f6a63;--bg:#f5f4f1;--card:#fff;--line:#eceae5;--radius:18px;--shadow:0 16px 44px -26px rgba(25,22,18,.4)}
*{box-sizing:border-box}
body{margin:0;font-family:'Plus Jakarta Sans',system-ui,sans-serif;color:var(--ink);background:var(--bg);-webkit-font-smoothing:antialiased}
a{text-decoration:none;color:inherit}
.wrap{max-width:1000px;margin:0 auto;padding:46px 22px 72px}
header .eyebrow{font-family:'Space Grotesk',sans-serif;font-weight:700;letter-spacing:.16em;text-transform:uppercase;font-size:.75rem;color:var(--orange)}
header h1{font-family:'Archivo Black',sans-serif;font-size:clamp(2rem,5vw,3rem);margin:.3rem 0 .2rem;line-height:1}
header p{color:var(--muted);margin:.2rem 0 0}
.priv{display:inline-flex;align-items:center;gap:.4rem;background:#fff5e6;color:var(--orange-d);font-weight:600;font-size:.82rem;padding:5px 12px;border-radius:999px;margin-top:14px;font-family:'Space Grotesk',sans-serif}
.logout{float:right;font-family:'Space Grotesk',sans-serif;font-weight:600;font-size:.82rem;color:var(--muted);border:1px solid var(--line);padding:7px 14px;border-radius:999px}
.logout:hover{border-color:var(--orange);color:var(--orange)}
h2.sec{font-family:'Space Grotesk',sans-serif;font-size:.82rem;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:var(--muted);margin:38px 0 14px;padding-bottom:8px;border-bottom:1px solid var(--line)}
.grid{display:grid;grid-template-columns:repeat(2,1fr);gap:14px}
.card{display:flex;gap:14px;align-items:flex-start;background:var(--card);border:1px solid var(--line);border-radius:var(--radius);padding:18px 20px;box-shadow:var(--shadow);transition:transform .14s,border-color .14s}
.card:hover{transform:translateY(-2px);border-color:var(--orange)}
.ic{flex:0 0 auto;width:44px;height:44px;border-radius:12px;background:#fff5e6;display:flex;align-items:center;justify-content:center;font-size:1.3rem}
.card .t{font-family:'Space Grotesk',sans-serif;font-weight:700;font-size:1.06rem;line-height:1.15}
.card .d{color:var(--muted);font-size:.9rem;margin:.2rem 0 .4rem}
.card .u{color:var(--orange-d);font-size:.82rem;font-weight:600;word-break:break-all}
.badge{display:inline-block;font-size:.68rem;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:#fff;background:var(--ink);padding:2px 8px;border-radius:999px;margin-left:8px;vertical-align:middle}
.badge.ext{background:var(--orange)}.badge.lock{background:#8a7a5f}
footer{color:var(--muted);font-size:.85rem;margin-top:44px;text-align:center}
.login{min-height:100vh;display:flex;align-items:center;justify-content:center;padding:22px}
.login-card{background:var(--card);border:1px solid var(--line);border-radius:22px;box-shadow:var(--shadow);padding:38px 34px;max-width:380px;width:100%;text-align:center}
.login-card .lk{font-size:2.2rem}
.login-card h1{font-family:'Archivo Black',sans-serif;font-size:1.5rem;margin:.4rem 0 .2rem}
.login-card p{color:var(--muted);margin:0 0 1.4rem;font-size:.95rem}
.login-card input{width:100%;font:inherit;padding:13px 15px;border:1.5px solid #e3e0da;border-radius:12px;margin-bottom:12px}
.login-card input:focus{outline:none;border-color:var(--orange)}
.login-card button{width:100%;background:var(--orange);color:#fff;font-family:'Space Grotesk',sans-serif;font-weight:700;font-size:1.02rem;border:none;border-radius:999px;padding:14px;cursor:pointer}
.login-card button:hover{background:var(--orange-d)}
.login-card .err{background:#fdecec;color:#b42318;border-radius:10px;padding:10px;font-size:.9rem;margin-bottom:12px}
.msg{text-align:center;padding:120px 20px;color:var(--muted)}
@media(max-width:680px){.grid{grid-template-columns:1fr}}
`;

function shell(body, title) {
  return `<!doctype html><html lang="es"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><title>${title}</title>
<link rel="icon" href="/favicon.ico">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Archivo+Black&family=Space+Grotesk:wght@500;600;700&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>${CSS}</style></head><body>${body}</body></html>`;
}

function loginPage(error) {
  return shell(
    `<div class="login"><form class="login-card" method="POST" action="/panel">
      <div class="lk">🔒</div>
      <h1>Panel BlackQuack</h1>
      <p>Ingresa la clave para ver tus accesos.</p>
      ${error ? `<div class="err">${error}</div>` : ''}
      <input type="password" name="password" placeholder="Clave de administrador" autocomplete="current-password" autofocus required>
      <button type="submit">Entrar</button>
    </form></div>`,
    'Panel · Acceso'
  );
}

function card(href, ic, title, desc, url, badge) {
  return `<a class="card" href="${href}" target="_blank" rel="noopener">
    <span class="ic">${ic}</span>
    <div><div class="t">${title}${badge || ''}</div>
      <div class="d">${desc}</div>
      <div class="u">${url}</div></div>
  </a>`;
}

function panelPage() {
  const body = `<div class="wrap">
    <a class="logout" href="/panel?logout">Cerrar sesión</a>
    <header>
      <p class="eyebrow">BlackQuack</p>
      <h1>Panel de accesos</h1>
      <p>Todos tus enlaces en un solo lugar.</p>
      <span class="priv">🔒 Página privada y protegida</span>
    </header>

    <h2 class="sec">Landings</h2>
    <div class="grid">
      ${card('/l/verano', '🎨', 'Taller de Verano', 'Landing del taller (reserva sin pago).', 'blackquack.cl/l/verano')}
      ${card('/l/guia-animacion', '📘', 'Guía de Animación', 'Landing de producto digital (venta directa).', 'blackquack.cl/l/guia-animacion', '<span class="badge">Producto</span>')}
    </div>

    <h2 class="sec">Familias</h2>
    <div class="grid">
      ${card('/familias', '👨‍👩‍👧', 'Zona de familias', 'Descargas privadas por edición.', 'blackquack.cl/familias')}
    </div>

    <h2 class="sec">Pagos (apoderados)</h2>
    <div class="grid">
      ${card('/animakids/pagos', '💳', 'Portal de pago', 'Mensualidades: el apoderado paga ingresando su RUT.', 'blackquack.cl/animakids/pagos')}
    </div>

    <h2 class="sec">Administración</h2>
    <div class="grid">
      ${card('/animakids/admin-pagos', '🗂️', 'Admin de talleres y pagos', 'Crear talleres, ver reservas, confirmar y enviar links de pago.', 'blackquack.cl/animakids/admin-pagos', '<span class="badge lock">Clave</span>')}
      ${card('https://blackquack.sanity.studio', '✏️', 'Sanity Studio', 'Contenido: landings, productos, testimonios, config.', 'blackquack.sanity.studio', '<span class="badge ext">Externo</span>')}
      ${card('https://blackquack.cl', '🦆', 'Sitio público', 'La tienda y el sitio principal.', 'blackquack.cl')}
      ${card('https://dash.cloudflare.com', '☁️', 'Cloudflare', 'Hosting, dominios, bases de datos y bindings.', 'dash.cloudflare.com', '<span class="badge ext">Externo</span>')}
    </div>

    <footer>Panel privado · BlackQuack · guárdalo en favoritos</footer>
  </div>`;
  return shell(body, 'Panel BlackQuack · Accesos');
}
