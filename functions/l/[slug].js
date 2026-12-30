/* Render de landings /l/<slug> (SSR). Lee la landing de Sanity (contenido) y,
   según su tipo, datos en vivo: taller → snapshot del evento en D1 (cupos/fechas);
   producto → precio/stock del catálogo. Pinta solo las secciones marcadas como
   visibles. Taller: formulario de reserva (/js/landing.js → /api/pagos/inscribir).
   Producto: card de compra (/js/landing-buy.js → /api/checkout → Flow).

   Diseño "nivel home". Dataset público → sin secretos. */

import { getLanding, img, SLUG_RE } from '../_lib/landing.js';
import { eventoSnapshot } from '../_lib/pagos.js';

const MO = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}
function money(n) {
  if (n == null || isNaN(n)) return '';
  return '$' + String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}
function fmtDate(ymd) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd || '')) return esc(ymd || '');
  const d = new Date(ymd + 'T12:00:00');
  return d.getDate() + ' de ' + MO[d.getMonth()];
}

// ---- Secciones compartidas (dependen solo del contenido de Sanity) ----
function beneSection(L, defaults) {
  if (L.mostrarBeneficios === false) return '';
  const items = (Array.isArray(L.beneficios) && L.beneficios.length) ? L.beneficios : (defaults || []);
  if (!items.length) return '';
  return `<section class="block"><div class="wrap">` +
    `<p class="eyebrow">Qué ofrecemos</p><h2 class="sec">${esc(L.beneficiosTitulo || 'Qué incluye')}</h2>` +
    `<div class="bene">` +
    items.map((b) => `<div class="item"><span class="ck">✓</span><div><b>${esc(b.titulo)}</b>${b.texto ? `<p>${esc(b.texto)}</p>` : ''}</div></div>`).join('') +
    `</div></div></section>`;
}
function galeriaSection(L) {
  if (!L.mostrarGaleria || !Array.isArray(L.galeria) || !L.galeria.length) return '';
  return `<section class="block"><div class="wrap">` +
    `<p class="eyebrow">Galería</p><h2 class="sec">${esc(L.galeriaTitulo || 'Un vistazo')}</h2>` +
    `<div class="galeria">` +
    L.galeria.map((u) => `<img src="${esc(img(u, 700, 700))}" alt="" loading="lazy">`).join('') +
    `</div></div></section>`;
}
function testiSection(L) {
  if (L.mostrarTestimonios === false) return '';
  return `<section class="block" id="testimonios" hidden><div class="wrap">` +
    `<p class="eyebrow" style="text-align:center">Reseñas</p><h2 class="sec" style="text-align:center">Lo que dicen las familias</h2>` +
    `<div class="grid" id="testiGrid"></div><p class="testi-foot">Reseñas reales de familias BlackQuack.</p></div></section>`;
}
function faqSection(L) {
  if (!L.mostrarFaq || !Array.isArray(L.faq) || !L.faq.length) return '';
  return `<section class="block"><div class="wrap" style="max-width:760px">` +
    `<p class="eyebrow">Dudas</p><h2 class="sec">${esc(L.faqTitulo || 'Preguntas frecuentes')}</h2>` +
    `<div class="faq">` +
    L.faq.map((q) => `<details class="faq-item"><summary>${esc(q.pregunta)}</summary><div class="faq-a">${esc(q.respuesta)}</div></details>`).join('') +
    `</div></div></section>`;
}
function aboutSection(L) {
  if (L.mostrarAbout === false || (!L.aboutTexto && !L.aboutTitulo)) return '';
  const aImg = img(L.aboutImagen, 900);
  return `<section class="block"><div class="wrap"><div class="about">` +
    `<div class="txt"><p class="eyebrow">Sobre nosotros</p><h2 class="sec">${esc(L.aboutTitulo || 'Sobre BlackQuack')}</h2>` +
    (L.aboutTexto ? `<p>${esc(L.aboutTexto)}</p>` : '') + `</div>` +
    (aImg ? `<img src="${esc(aImg)}" alt="BlackQuack" loading="lazy">` : '') +
    `</div></div></section>`;
}
function footer() {
  return `<footer><p>BlackQuack · <a href="https://blackquack.cl">blackquack.cl</a></p></footer>`;
}

function page({ title, desc, heroImg, body, bqConfig, client }) {
  const og = heroImg ? `<meta property="og:image" content="${esc(heroImg)}">` : '';
  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · BlackQuack</title>
<meta name="description" content="${esc(desc)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:type" content="website">${og}
<link rel="icon" href="/favicon.ico">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Archivo+Black&family=Space+Grotesk:wght@500;600;700&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>${CSS}</style>
</head>
<body>
${body}
<script>window.__BQ__=${JSON.stringify(bqConfig)};</script>
<script src="${client || '/js/landing.js'}" defer></script>
<script src="/js/testimonios.js" defer></script>
</body>
</html>`;
}

const CSS = `
:root{--orange:#F39200;--orange-d:#d97e00;--yellow:#DEC520;--ink:#191919;--muted:#6f6a63;--bg:#f5f4f1;--card:#fff;--line:#eceae5;--radius:22px;--shadow:0 18px 50px -24px rgba(25,22,18,.35)}
*{box-sizing:border-box}
html{scroll-behavior:smooth}
body{margin:0;font-family:'Plus Jakarta Sans',system-ui,sans-serif;color:var(--ink);background:var(--bg);line-height:1.6;-webkit-font-smoothing:antialiased}
img{max-width:100%;display:block}
a{color:inherit}
.wrap{max-width:1080px;margin:0 auto;padding:0 22px}
.btn{display:inline-flex;align-items:center;gap:.5rem;background:var(--orange);color:#fff;font-family:'Space Grotesk',sans-serif;font-weight:700;font-size:1.06rem;border:none;border-radius:999px;padding:16px 30px;cursor:pointer;text-decoration:none;box-shadow:0 10px 24px -10px rgba(243,146,0,.7);transition:transform .15s,background .15s}
.btn:hover{background:var(--orange-d);transform:translateY(-2px)}
.btn[disabled]{opacity:.6;cursor:default;transform:none}
.eyebrow{font-family:'Space Grotesk',sans-serif;font-weight:700;letter-spacing:.14em;text-transform:uppercase;font-size:.78rem;color:var(--orange)}
h2.sec{font-family:'Archivo Black',sans-serif;font-size:clamp(1.6rem,3.4vw,2.4rem);line-height:1.05;margin:.3rem 0 1.4rem}
section.block{padding:clamp(48px,7vw,84px) 0}
/* HERO */
.hero{position:relative;min-height:88vh;display:flex;align-items:flex-end;color:#fff;overflow:hidden;background:linear-gradient(130deg,#2a1c05,#5a3a06)}
.hero .bg{position:absolute;inset:0;background-size:cover;background-position:center;z-index:0}
.hero::after{content:"";position:absolute;inset:0;background:linear-gradient(180deg,rgba(10,8,4,.15) 0%,rgba(10,8,4,.2) 40%,rgba(10,8,4,.82) 100%);z-index:1}
.hero.nophoto{background:radial-gradient(1200px 600px at 20% -10%,#ffb347 0%,transparent 55%),linear-gradient(135deg,#F39200,#DEC520)}
.hero.nophoto::after{background:linear-gradient(180deg,rgba(0,0,0,0) 30%,rgba(60,30,0,.45) 100%)}
.hero-inner{position:relative;z-index:2;width:100%;padding-top:140px;padding-bottom:clamp(40px,6vw,72px)}
.hero h1{font-family:'Archivo Black',sans-serif;font-size:clamp(2.6rem,7vw,5rem);line-height:.98;margin:.6rem 0 .4rem;text-shadow:0 2px 30px rgba(0,0,0,.3)}
.hero .sub{font-size:clamp(1.05rem,2.2vw,1.35rem);max-width:640px;opacity:.95;margin:0 0 1.8rem}
.cupos{display:inline-flex;align-items:center;gap:.55rem;background:rgba(255,255,255,.96);color:var(--ink);font-family:'Space Grotesk',sans-serif;font-weight:700;font-size:.98rem;padding:9px 18px;border-radius:999px;margin-bottom:1.3rem}
.cupos .dot{width:9px;height:9px;border-radius:50%;background:#1fab54}
.cupos.low .dot{background:var(--orange)}
.cupos.full{opacity:.85}.cupos.full .dot{background:#c23b3b}
.hero-cta{margin-top:.4rem}
/* DETALLES */
.detalles{background:var(--card);border:1px solid var(--line);border-radius:var(--radius);box-shadow:var(--shadow);display:grid;grid-template-columns:repeat(4,1fr);overflow:hidden}
.detalles.c3{grid-template-columns:repeat(3,1fr)}
.detalles .cell{padding:26px 24px;border-left:1px solid var(--line)}
.detalles .cell:first-child{border-left:none}
.detalles .k{font-family:'Space Grotesk',sans-serif;font-weight:700;letter-spacing:.1em;text-transform:uppercase;font-size:.72rem;color:var(--muted);margin-bottom:.7rem}
.detalles .v{font-family:'Space Grotesk',sans-serif;font-weight:700;font-size:1.12rem;line-height:1.25}
.detalles .v.price{color:var(--orange);font-size:1.5rem}
/* BENEFICIOS */
.bene{display:grid;grid-template-columns:repeat(2,1fr);gap:18px}
.bene .item{display:flex;gap:14px;background:var(--card);border:1px solid var(--line);border-radius:16px;padding:20px 22px}
.bene .ck{flex:0 0 auto;width:30px;height:30px;border-radius:50%;background:#fff5e6;color:var(--orange);display:flex;align-items:center;justify-content:center;font-weight:800}
.bene .item b{font-family:'Space Grotesk',sans-serif;font-size:1.05rem}
.bene .item p{margin:.15rem 0 0;color:var(--muted);font-size:.97rem}
/* GALERIA */
.galeria{display:grid;grid-template-columns:repeat(3,1fr);gap:14px}
.galeria img{aspect-ratio:1/1;object-fit:cover;width:100%;border-radius:16px;border:1px solid var(--line)}
/* FORM / COMPRA */
.reservar{background:linear-gradient(180deg,#fff,#faf8f4);border-top:1px solid var(--line)}
.form-card{background:var(--card);border:1px solid var(--line);border-radius:var(--radius);box-shadow:var(--shadow);padding:clamp(24px,4vw,40px);max-width:640px;margin:0 auto}
.form-card h2{font-family:'Archivo Black',sans-serif;font-size:1.6rem;margin:0 0 .3rem}
.form-card .lead{color:var(--muted);margin:0 0 1.4rem}
.buy-price{display:flex;align-items:baseline;gap:.6rem;margin:0 0 1.2rem}
.buy-price .amt{font-family:'Archivo Black',sans-serif;font-size:2.4rem;color:var(--orange)}
.buy-price .fmt{color:var(--muted);font-weight:600}
label{display:block;font-family:'Space Grotesk',sans-serif;font-weight:600;font-size:.92rem;margin:.9rem 0 .35rem}
input{width:100%;font:inherit;padding:13px 15px;border:1.5px solid #e3e0da;border-radius:12px;background:#fff;transition:border .15s}
input:focus{outline:none;border-color:var(--orange)}
.row2{display:grid;grid-template-columns:1fr 1fr;gap:14px}
.nino{display:grid;grid-template-columns:1fr 90px 44px;gap:10px;margin-bottom:10px}
.n-del{border:1.5px solid #e3e0da;background:#fff;border-radius:12px;font-size:1.3rem;line-height:1;color:var(--muted);cursor:pointer}
.n-del:hover{border-color:#e0a; color:#c23b3b}
.addn{background:none;border:1.5px dashed #d8d4cc;color:var(--muted);border-radius:12px;padding:11px;width:100%;cursor:pointer;font:inherit;font-weight:600;margin-top:2px}
.addn:hover{border-color:var(--orange);color:var(--orange)}
.hint{font-size:.85rem;color:var(--muted);margin-top:.4rem}
.form-card .btn{width:100%;justify-content:center;margin-top:1.3rem}
.secure{text-align:center;color:var(--muted);font-size:.85rem;margin-top:.9rem}
.err{display:none;background:#fdecec;color:#b42318;border-radius:12px;padding:12px 15px;font-size:.95rem;margin-top:1rem}
.banner{max-width:640px;margin:0 auto;background:#fff8ec;border:1px solid #f3dca8;border-radius:var(--radius);padding:28px 30px;text-align:center}
.banner h3{font-family:'Space Grotesk',sans-serif;margin:.2rem 0 .4rem;font-size:1.3rem}
.banner p{margin:0;color:var(--muted)}
.success{display:none;max-width:640px;margin:0 auto;text-align:center}
.success .party{font-size:3rem}
.success h2{font-family:'Archivo Black',sans-serif;color:var(--orange);font-size:1.9rem;margin:.4rem 0 .6rem}
.success p{color:var(--muted);max-width:460px;margin:.3rem auto}
/* TESTIMONIOS (markup de js/testimonios.js) */
#testimonios .grid{display:grid;grid-template-columns:repeat(2,1fr);gap:16px}
.testi-card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:22px}
.testi-stars{letter-spacing:2px;margin-bottom:.5rem}
.testi-stars .on{color:var(--orange)}.testi-stars .off{color:#e2ddd4}
.testi-text{margin:0 0 1rem}
.testi-person{display:flex;align-items:center;gap:12px}
.testi-av,.testi-ini{width:42px;height:42px;border-radius:50%;flex:0 0 auto}
.testi-ini{background:#fff5e6;color:var(--orange);display:flex;align-items:center;justify-content:center;font-weight:800;font-family:'Space Grotesk',sans-serif}
.testi-av{object-fit:cover}
.testi-person b{font-weight:700;font-family:'Space Grotesk',sans-serif;line-height:1.1;display:block}
.testi-person span{font-size:.85rem;color:var(--muted)}
.testi-foot{text-align:center;color:var(--muted);font-size:.9rem;margin-top:1.2rem}
/* FAQ */
.faq-item{border:1px solid var(--line);border-radius:14px;background:var(--card);margin-bottom:10px;overflow:hidden}
.faq-item summary{list-style:none;cursor:pointer;padding:18px 20px;font-family:'Space Grotesk',sans-serif;font-weight:600;font-size:1.05rem;display:flex;justify-content:space-between;align-items:center;gap:1rem}
.faq-item summary::-webkit-details-marker{display:none}
.faq-item summary::after{content:"+";color:var(--orange);font-size:1.5rem;font-weight:700;line-height:1;transition:transform .2s}
.faq-item[open] summary::after{transform:rotate(45deg)}
.faq-a{padding:0 20px 18px;color:var(--muted)}
/* ABOUT */
.about{display:grid;grid-template-columns:1.1fr .9fr;gap:40px;align-items:center}
.about .txt h2{margin-top:0}
.about .txt p{color:var(--muted);font-size:1.05rem}
.about img{border-radius:var(--radius);box-shadow:var(--shadow)}
/* FOOTER */
footer{background:var(--ink);color:#cfc9c0;text-align:center;padding:40px 22px;font-size:.92rem}
footer a{color:var(--yellow);text-decoration:none;font-weight:600}
@media(max-width:820px){
  .detalles,.detalles.c3{grid-template-columns:repeat(2,1fr)}
  .detalles .cell:nth-child(3){border-left:none}
  .detalles .cell:nth-child(3),.detalles .cell:nth-child(4){border-top:1px solid var(--line)}
  .bene,.about,#testimonios .grid{grid-template-columns:1fr}
  .galeria{grid-template-columns:repeat(2,1fr)}
  .about img{order:-1}
}
@media(max-width:480px){.row2{grid-template-columns:1fr}.nino{grid-template-columns:1fr 70px 40px}}
`;

export async function onRequest({ request, env, params }) {
  const slug = (params.slug || '').toLowerCase();
  if (!SLUG_RE.test(slug)) return notFound();

  let L;
  try { L = await getLanding(env, slug); } catch (e) { console.error('[landing]', e.message); }
  if (!L) return notFound();

  if (L.tipo === 'producto') return renderProducto(L);
  return renderTaller(env, L);
}

function htmlResponse(html, status) {
  return new Response(html, {
    status: status || 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=30, s-maxage=30' },
  });
}

function notFound() {
  return htmlResponse(page({
    title: 'No encontrada', desc: '', heroImg: '', bqConfig: {}, body:
      '<section class="block"><div class="wrap" style="text-align:center;padding:120px 0">' +
      '<p class="eyebrow">BlackQuack</p><h2 class="sec">Esta página no existe o no está publicada.</h2>' +
      '<a class="btn" href="https://blackquack.cl">Ir al inicio</a></div></section>'
  }), 404);
}

async function renderTaller(env, L) {
  const snap = env.ORDERS_DB && L.tallerId ? await eventoSnapshot(env.ORDERS_DB, L.tallerId) : null;
  const t = snap ? snap.taller : null;

  const nombre = L.heroTitulo || (t && t.nombre) || L.titulo || 'Taller BlackQuack';
  const bajada = L.heroBajada || (t && t.descripcion) || '';
  const ctaText = L.heroCta || 'Reservar cupo';
  const hero = img(L.heroImagen, 1900);

  const cupos = (snap && L.mostrarContador !== false && snap.cuposLibres != null)
    ? '<span class="cupos" id="cupos"><span class="dot"></span><span id="cupos-txt">Cupos limitados</span></span>' : '';
  const heroHtml =
    `<header class="hero ${hero ? '' : 'nophoto'}">` +
    (hero ? `<div class="bg" style="background-image:url('${esc(hero)}')"></div>` : '') +
    `<div class="hero-inner"><div class="wrap">` +
    `<p class="eyebrow" style="color:var(--yellow)">BlackQuack · Taller</p>` +
    `<h1>${esc(nombre)}</h1>` +
    (bajada ? `<p class="sub">${esc(bajada)}</p>` : '') +
    cupos +
    `<div class="hero-cta"><a class="btn" href="#reservar">${esc(ctaText)} →</a></div>` +
    `</div></div></header>`;

  // Detalles
  let detallesHtml = '';
  if (t && L.mostrarDetalles !== false) {
    const cells = [];
    if (t.fecha_desc) cells.push(['Fechas', esc(t.fecha_desc)]);
    cells.push(['Lugar', t.lugar ? esc(t.lugar) : 'Por confirmar']);
    if (t.monto) cells.push(['Valor por niño/a', money(t.monto), 'price']);
    if (t.fecha_limite) cells.push(['Reserva hasta', fmtDate(t.fecha_limite)]);
    if (cells.length) {
      detallesHtml =
        `<section class="block" id="detalles"><div class="wrap"><div class="detalles${cells.length === 3 ? ' c3' : ''}">` +
        cells.map((c) => `<div class="cell"><div class="k">${c[0]}</div><div class="v ${c[2] || ''}">${c[1]}</div></div>`).join('') +
        `</div></div></section>`;
    }
  }

  // Reservar (form / banner / próximamente)
  const success =
    `<div class="success" id="success"><div class="party">🎉</div>` +
    `<h2>¡Reserva recibida!</h2>` +
    `<p>Te enviamos un correo de confirmación. Cuando confirmemos el taller, recibirás el link de pago para asegurar el cupo.</p>` +
    `<p class="hint">Revisa tu bandeja (y spam) en los próximos minutos.</p></div>`;
  let reservarHtml = '';
  if (!snap) {
    reservarHtml = `<div class="banner"><h3>Inscripciones próximamente</h3><p>Estamos afinando los últimos detalles. Vuelve pronto para reservar tu cupo.</p></div>`;
  } else if (!snap.abierta) {
    const msg = snap.lleno
      ? ['Cupos agotados', 'Se llenaron los cupos de este taller. Escríbenos para la lista de espera.']
      : snap.vencida
        ? ['Inscripciones cerradas', 'El plazo para reservar terminó. Escríbenos y te avisamos de la próxima edición.']
        : ['Inscripciones cerradas', 'Por ahora las inscripciones están cerradas. Vuelve pronto.'];
    reservarHtml = `<div class="banner"><h3>${esc(msg[0])}</h3><p>${esc(msg[1])}</p></div>` + success;
  } else {
    reservarHtml =
      `<div class="form-card" id="form-card">` +
      `<h2>Reserva tu cupo</h2>` +
      `<p class="lead">Completa tus datos. <b>No se paga ahora</b>: cuando confirmemos el taller te enviamos el link de pago.</p>` +
      `<form id="form" novalidate>` +
      `<div class="row2"><div><label for="f-nombre">Nombre del apoderado/a</label><input id="f-nombre" type="text" autocomplete="name" required></div>` +
      `<div><label for="f-email">Correo</label><input id="f-email" type="email" autocomplete="email" required></div></div>` +
      `<div class="row2"><div><label for="f-tel">Teléfono</label><input id="f-tel" type="tel" autocomplete="tel" placeholder="+56 9 ..." required></div>` +
      `<div><label for="f-rut">RUT</label><input id="f-rut" type="text" placeholder="12.345.678-9" required></div></div>` +
      `<label>Niños/as a inscribir</label><div id="ninos"></div>` +
      `<button type="button" class="addn" id="addNino">+ Agregar otro niño/a</button>` +
      `<div class="err" id="err"></div>` +
      `<button type="submit" class="btn" id="submit">${esc(ctaText)} →</button>` +
      `</form></div>` + success;
  }
  const reservarSection = `<section class="block reservar" id="reservar"><div class="wrap">${reservarHtml}</div></section>`;

  const beneDefaults = [
    { titulo: 'Materiales incluidos', texto: 'Todo listo para crear.' },
    { titulo: 'Guiado por nuestro equipo', texto: 'Acompañamiento cercano.' },
    { titulo: 'Cupos reducidos', texto: 'Experiencia personalizada.' },
    { titulo: 'Reserva sin pagar', texto: 'Solo pagas cuando confirmamos el cupo.' },
  ];

  const body = heroHtml + detallesHtml + beneSection(L, beneDefaults) + galeriaSection(L) +
    reservarSection + testiSection(L) + faqSection(L) + aboutSection(L) + footer();

  const bqConfig = snap && snap.abierta ? {
    tallerId: L.tallerId, ctaText,
    cuposLibres: L.mostrarContador === false ? null : snap.cuposLibres,
    cupoMax: t.cupo_max, lleno: snap.lleno,
  } : { ctaText };

  return htmlResponse(page({ title: nombre, desc: bajada || nombre, heroImg: hero, body, bqConfig, client: '/js/landing.js' }));
}

function renderProducto(L) {
  const p = L.producto || {};
  const nombre = L.heroTitulo || p.title || L.titulo || 'Producto BlackQuack';
  const bajada = L.heroBajada || p.description || '';
  const ctaText = L.heroCta || 'Comprar';
  const hero = img(L.heroImagen || p.image_url, 1900);
  const digital = !!p.digital;
  const precio = p.price || null;

  // Contador: stock (físico) o "Descarga inmediata" (digital)
  let badge = '';
  if (L.mostrarContador !== false) {
    if (!digital && p.stock != null) {
      const agot = p.stock <= 0;
      badge = `<span class="cupos${agot ? ' full' : (p.stock <= 5 ? ' low' : '')}"><span class="dot"></span>${agot ? 'Agotado' : 'Quedan ' + p.stock + ' disponibles'}</span>`;
    } else if (digital) {
      badge = `<span class="cupos"><span class="dot"></span>Descarga inmediata</span>`;
    }
  }

  const heroHtml =
    `<header class="hero ${hero ? '' : 'nophoto'}">` +
    (hero ? `<div class="bg" style="background-image:url('${esc(hero)}')"></div>` : '') +
    `<div class="hero-inner"><div class="wrap">` +
    `<p class="eyebrow" style="color:var(--yellow)">BlackQuack · ${digital ? 'Producto digital' : 'Tienda'}</p>` +
    `<h1>${esc(nombre)}</h1>` + (bajada ? `<p class="sub">${esc(bajada)}</p>` : '') +
    badge +
    `<div class="hero-cta"><a class="btn" href="#comprar">${esc(ctaText)} →</a></div>` +
    `</div></div></header>`;

  // Detalles
  let detallesHtml = '';
  if (L.mostrarDetalles !== false) {
    const cells = [];
    if (precio) cells.push(['Valor', money(precio), 'price']);
    cells.push(['Formato', digital ? 'Digital (PDF)' : 'Físico']);
    cells.push(['Entrega', digital ? 'Descarga al pagar' : 'Despacho a domicilio']);
    detallesHtml =
      `<section class="block"><div class="wrap"><div class="detalles${cells.length === 3 ? ' c3' : ''}">` +
      cells.map((c) => `<div class="cell"><div class="k">${c[0]}</div><div class="v ${c[2] || ''}">${c[1]}</div></div>`).join('') +
      `</div></div></section>`;
  }

  // Card de compra
  const agotadoFisico = !digital && p.stock != null && p.stock <= 0;
  let compraInner;
  if (!p.id) {
    compraInner = `<div class="banner"><h3>Producto no disponible</h3><p>Vincula un producto del catálogo en Sanity para habilitar la compra.</p></div>`;
  } else if (agotadoFisico) {
    compraInner = `<div class="banner"><h3>Agotado</h3><p>Este producto está sin stock por ahora. Escríbenos para avisarte cuando vuelva.</p></div>`;
  } else {
    compraInner =
      `<div class="form-card" id="form-card">` +
      `<div class="buy-price"><span class="amt">${money(precio)}</span>${digital ? `<span class="fmt">· PDF descargable</span>` : ''}</div>` +
      `<p class="lead">${digital ? 'Paga y recibe la descarga al instante en tu correo.' : 'Completa tu compra con despacho a domicilio.'}</p>` +
      `<form id="buyForm" novalidate>` +
      `<label for="buyEmail">Tu correo</label><input id="buyEmail" type="email" autocomplete="email" placeholder="tucorreo@ejemplo.com" required>` +
      `<div class="err" id="buyErr"></div>` +
      `<button type="submit" class="btn" id="buyBtn">${esc(ctaText)} →</button>` +
      `<p class="secure">🔒 Pago seguro con Flow${digital ? ' · recibes el enlace de descarga por correo' : ''}</p>` +
      `</form></div>`;
  }
  const compraSection = `<section class="block reservar" id="comprar"><div class="wrap">${compraInner}</div></section>`;

  const beneDefaults = digital ? [
    { titulo: 'Descarga inmediata', texto: 'Al pagar, el enlace llega a tu correo.' },
    { titulo: 'PDF listo para imprimir', texto: 'Úsalo en casa o en la sala.' },
    { titulo: 'Para toda la familia', texto: 'Actividades simples y guiadas.' },
    { titulo: 'Pago seguro', texto: 'Con Flow, el medio de pago chileno.' },
  ] : [
    { titulo: 'Hecho con cariño', texto: 'Calidad BlackQuack.' },
    { titulo: 'Despacho a todo Chile', texto: 'Lo enviamos a tu casa.' },
    { titulo: 'Pago seguro', texto: 'Con Flow.' },
  ];

  const body = heroHtml + detallesHtml + beneSection(L, beneDefaults) + galeriaSection(L) +
    compraSection + testiSection(L) + faqSection(L) + aboutSection(L) + footer();

  const bqConfig = (p.id && !agotadoFisico) ? { sku: p.id, ctaText } : { ctaText };

  return htmlResponse(page({ title: nombre, desc: bajada || nombre, heroImg: hero, body, bqConfig, client: '/js/landing-buy.js' }));
}
