/* BlackQuack — página de seguimiento del pedido (seguimiento.html).
   Lee ?order=BQ-XXXX (o un buscador) y pinta el estado desde /api/order/status. */
(function () {
  'use strict';

  var app = document.getElementById('sgApp');
  var esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  var CLP = function (n) { return '$' + Math.round(Number(n) || 0).toLocaleString('es-CL'); };
  function icons() { if (window.lucide) lucide.createIcons(); }

  // Pasos visibles (espejo de functions/_lib/fulfillment.js). Índice por estado:
  var STEPS = [
    { key: 'en_preparacion', label: 'En preparación', icon: 'package' },
    { key: 'despachado', label: 'Despachado', icon: 'package-check' },
    { key: 'en_transito', label: 'En camino', icon: 'truck' },
    { key: 'entregado', label: 'Entregado', icon: 'home' },
  ];
  // Mapea el fulfillment del backend al índice de la barra.
  var STEP_INDEX = { en_preparacion: 0, despachado: 1, en_transito: 2, en_reparto: 2, entregado: 3 };

  function stepsHTML(fulfillment) {
    var cur = STEP_INDEX[fulfillment];
    if (cur == null) cur = 0;
    return '<div class="sg-steps">' + STEPS.map(function (s, i) {
      var cls = i < cur ? 'done' : (i === cur ? 'current' : '');
      var ic = i < cur ? 'check' : s.icon;
      return '<div class="sg-step ' + cls + '"><div class="dot"><i data-lucide="' + ic + '"></i></div><div class="lbl">' + esc(s.label) + '</div></div>';
    }).join('') + '</div>';
  }

  function etaText(e) {
    if (!e) return null;
    return e.desde === e.hasta ? 'Alrededor del ' + e.hastaLabel
      : 'Entre el ' + e.desdeLabel + ' y el ' + e.hastaLabel;
  }

  function searchHTML(msg) {
    return '<div class="sg-card">' +
      '<h1 class="sg-h">Sigue tu pedido</h1>' +
      '<p class="sg-sub">Ingresa el número de orden que te llegó al pagar (empieza con <b>BQ-</b>).</p>' +
      (msg ? '<p style="color:#e5484d;font-size:.86rem;margin-bottom:12px;font-weight:600">' + esc(msg) + '</p>' : '') +
      '<div class="sg-search">' +
        '<input id="sgInput" type="text" placeholder="BQ-XXXXXXXX" autocomplete="off" spellcheck="false">' +
        '<button class="sg-btn" id="sgGo"><i data-lucide="search"></i> Buscar</button>' +
      '</div></div>';
  }

  function renderSearch(msg) {
    app.innerHTML = searchHTML(msg);
    var input = document.getElementById('sgInput');
    var go = function () {
      var code = (input.value || '').trim().toUpperCase();
      if (code) { history.replaceState(null, '', 'seguimiento.html?order=' + encodeURIComponent(code)); load(code); }
    };
    document.getElementById('sgGo').addEventListener('click', go);
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter') go(); });
    input.focus();
    icons();
  }

  // --- Descargas de productos digitales (email + nº de orden → /api/download/grant) ---
  function downloadsCardHTML() {
    return '<div class="sg-card" id="sgDl" style="margin-top:18px">' +
      '<div class="sg-badge"><i data-lucide="download"></i> Descargas</div>' +
      '<h2 class="sg-h" style="font-size:1.15rem">Tus archivos digitales</h2>' +
      '<p class="sg-sub">Ingresa el <b>email</b> con el que compraste para ver tus descargas. El enlace dura <b>72 horas</b> y permite hasta <b>5 descargas</b> por archivo.</p>' +
      '<div class="sg-search">' +
        '<input id="sgDlEmail" type="email" placeholder="tu@email.com" autocomplete="email" spellcheck="false">' +
        '<button class="sg-btn" id="sgDlGo"><i data-lucide="unlock"></i> Ver mis descargas</button>' +
      '</div>' +
      '<div id="sgDlMsg" style="font-size:.86rem;margin-top:10px"></div>' +
      '<div id="sgDlList" style="margin-top:4px"></div>' +
    '</div>';
  }

  function wireDownloads(order) {
    var emailEl = document.getElementById('sgDlEmail');
    var goEl = document.getElementById('sgDlGo');
    var msgEl = document.getElementById('sgDlMsg');
    var listEl = document.getElementById('sgDlList');
    if (!emailEl || !goEl) return;

    function setMsg(t, err) {
      msgEl.innerHTML = t ? '<span style="color:' + (err ? '#e5484d' : '#2b8a3e') + ';font-weight:600">' + esc(t) + '</span>' : '';
    }
    async function post(body) {
      var res = await fetch('/api/download/grant', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      var d = await res.json().catch(function () { return null; });
      return { res: res, d: d };
    }
    // Formatea el tiempo restante de la ventana de 72 h (va descontando en vivo).
    function fmtLeft(ms) {
      if (ms <= 0) return null;
      var s = Math.floor(ms / 1000);
      var d = Math.floor(s / 86400); s -= d * 86400;
      var h = Math.floor(s / 3600); s -= h * 3600;
      var m = Math.floor(s / 60); s -= m * 60;
      if (d > 0) return d + 'd ' + h + 'h ' + m + 'm';
      if (h > 0) return h + 'h ' + m + 'm ' + s + 's';
      return m + 'm ' + s + 's';
    }
    var ticker = null;
    function startTicker() {
      if (ticker) { clearInterval(ticker); ticker = null; }
      function tick() {
        var now = Date.now(), any = false;
        [].forEach.call(listEl.querySelectorAll('[data-exp]'), function (el) {
          any = true;
          var exp = parseInt(el.getAttribute('data-exp'), 10) || 0;
          var left = fmtLeft(exp - now);
          if (left) { el.textContent = 'expira en ' + left; }
          else {
            el.textContent = 'caducado'; el.style.color = '#e5484d';
            var row = el.closest('.sg-dl-row');
            if (row) { var b = row.querySelector('[data-dl]'); if (b) { b.disabled = true; b.style.opacity = '.5'; } }
          }
        });
        if (!any && ticker) { clearInterval(ticker); ticker = null; }
      }
      tick();
      ticker = setInterval(tick, 1000);
    }
    function itemHTML(it) {
      var exp = it.expiresAt ? Date.parse(it.expiresAt) : 0;
      var counter = it.max ? ('<b>' + it.remaining + '</b> de ' + it.max + ' descargas') : ('Descargas restantes: ' + it.remaining);
      var meta;
      if (it.available) {
        meta = '<i data-lucide="download" style="width:13px;height:13px;vertical-align:-2px"></i> ' + counter +
          ' &nbsp;·&nbsp; <i data-lucide="clock" style="width:13px;height:13px;vertical-align:-2px"></i> <span data-exp="' + exp + '">…</span>';
      } else {
        meta = 'No disponible (caducó o sin cupo)';
      }
      return '<div class="sg-dl-row" style="display:flex;justify-content:space-between;align-items:center;gap:12px;padding:12px 0;border-top:1px solid #eee">' +
        '<div><div style="font-weight:600">' + esc(it.title) + '</div>' +
        '<div style="font-size:.8rem;color:#9a9a9a">' + esc(it.filename) + ' · ' + meta + '</div></div>' +
        (it.available ? '<button class="sg-btn" data-dl="' + esc(it.productId) + '"><i data-lucide="download"></i> Descargar</button>' : '') +
      '</div>';
    }
    // Autorización: {access} del LINK MÁGICO del correo (?k=), o {email} tecleado.
    var accessTok = '';
    try { accessTok = new URLSearchParams(location.search).get('k') || ''; } catch (e) { accessTok = ''; }
    var auth = null;

    function showEmailForm(note) {
      var s = emailEl.closest('.sg-search'); if (s) s.style.display = '';
      var sub = document.querySelector('#sgDl .sg-sub');
      if (sub && note) sub.textContent = note;
    }
    async function list() {
      if (accessTok) {
        auth = { access: accessTok };
      } else {
        var email = (emailEl.value || '').trim().toLowerCase();
        if (!email) { setMsg('Ingresa tu email.', true); return; }
        auth = { email: email };
      }
      goEl.disabled = true; setMsg('Buscando…');
      try {
        var r = await post(Object.assign({ order: order }, auth));
        if (!r.d || !r.d.ok) {
          // Si el link mágico falló (caducó/ inválido), volvemos a pedir el email.
          if (accessTok) { accessTok = ''; showEmailForm('Ingresa el email con el que compraste para ver tus descargas.'); }
          setMsg((r.d && r.d.error) || 'No pudimos ver tus descargas.', true); listEl.innerHTML = ''; return;
        }
        setMsg('');
        listEl.innerHTML = r.d.items.map(itemHTML).join('');
        icons();
        startTicker();
        [].forEach.call(listEl.querySelectorAll('[data-dl]'), function (btn) {
          btn.addEventListener('click', function () { getOne(btn.getAttribute('data-dl'), btn); });
        });
      } catch (e) { setMsg('Error de red. Reintenta.', true); }
      finally { goEl.disabled = false; }
    }
    async function getOne(productId, btn) {
      btn.disabled = true;
      var old = btn.innerHTML; btn.innerHTML = '<i data-lucide="loader"></i> Generando…'; icons();
      try {
        var r = await post(Object.assign({ order: order, productId: productId }, auth));
        if (!r.d || !r.d.ok) { setMsg((r.d && r.d.error) || 'No se pudo generar el enlace.', true); btn.disabled = false; btn.innerHTML = old; icons(); return; }
        window.location.href = r.d.url; // dispara la descarga
        setMsg('Descarga iniciada. Si no parte sola, revisa tu carpeta de descargas.');
        setTimeout(list, 1500); // refresca el cupo restante
      } catch (e) { setMsg('Error de red. Reintenta.', true); btn.disabled = false; btn.innerHTML = old; icons(); }
    }
    goEl.addEventListener('click', list);
    emailEl.addEventListener('keydown', function (e) { if (e.key === 'Enter') list(); });

    // LINK MÁGICO: con ?k=, autentica y abre las descargas sin pedir email.
    if (accessTok) {
      var sForm = emailEl.closest('.sg-search'); if (sForm) sForm.style.display = 'none';
      var sub0 = document.querySelector('#sgDl .sg-sub');
      if (sub0) sub0.textContent = 'Tus archivos están listos. El acceso dura 72 h y permite 5 descargas por archivo.';
      list();
    }
  }

  function renderOrder(d) {
    var cancelled = d.fulfillment === 'cancelado';
    var pendingPay = d.pago !== 'paid';
    var digitalOnly = !!d.digital_only;                      // carrito 100% digital
    var paidDigital = digitalOnly && !pendingPay && !cancelled;
    var showDl = !!d.digital && d.pago === 'paid' && !cancelled; // hay descargas que mostrar
    var eta = etaText(d.entrega);
    var itemsTxt = (d.items || []).map(function (i) {
      return esc(i.title) + (i.variant ? ' (' + esc(i.variant) + ')' : '') + ' ×' + i.qty;
    }).join(', ');

    var head =
      '<div class="sg-badge' + (cancelled ? ' cancel' : '') + '">' +
        '<i data-lucide="' + (cancelled ? 'x-circle' : paidDigital ? 'check-circle' : 'package') + '"></i> ' +
        esc(cancelled ? (d.fulfillmentLabel || 'Cancelado')
          : pendingPay ? 'Pendiente de pago'
          : paidDigital ? 'Pagado'
          : (d.fulfillmentLabel || 'En preparación')) + '</div>' +
      '<h1 class="sg-h">Orden <span class="sg-order-code">' + esc(d.order) + '</span></h1>' +
      '<p class="sg-sub">' + (cancelled
        ? 'Este pedido fue cancelado o no se completó el pago.'
        : pendingPay
          ? 'Estamos esperando la confirmación del pago.'
          : paidDigital
            ? 'Tu pago fue aprobado. Descarga tus archivos más abajo.'
            : 'Sigue el avance de tu pedido acá.') + '</p>';

    var progress = (cancelled || pendingPay || digitalOnly) ? '' : stepsHTML(d.fulfillment);

    var retiro = d.metodo === 'retiro_punto';
    var courierName = d.courierLabel || 'el courier';
    var rows = '';
    if (eta && !cancelled) rows += '<div class="r"><span class="k">Entrega estimada</span><span class="v">' + esc(eta) + '</span></div>';
    if (retiro && d.punto) rows += '<div class="r"><span class="k">Retiro en</span><span class="v">' + esc(d.punto) + (d.comuna ? '<br><span style="color:#9a9a9a">' + esc(d.comuna) + '</span>' : '') + '</span></div>';
    else if (d.comuna) rows += '<div class="r"><span class="k">Despacho a</span><span class="v">' + esc(d.comuna) + '</span></div>';
    if (itemsTxt) rows += '<div class="r"><span class="k">Productos</span><span class="v">' + itemsTxt + '</span></div>';
    if (d.amount != null) rows += '<div class="r"><span class="k">Total pagado</span><span class="v">' + esc(CLP(d.amount)) + '</span></div>';

    var track = '';
    if (d.tracking && d.tracking.ot) {
      track = '<div class="sg-track">' +
        '<div style="font-family:var(--font-title);font-weight:600;font-size:.8rem;color:#8a6d3b;margin-bottom:6px">N° DE SEGUIMIENTO ' + esc(courierName.toUpperCase()) + '</div>' +
        '<div class="num">' + esc(d.tracking.ot) + '</div>' +
        (d.tracking.url ? '<a href="' + esc(d.tracking.url) + '" target="_blank" rel="noopener"><i data-lucide="external-link"></i> Seguir en ' + esc(courierName) + '</a>' : '') +
      '</div>';
    }

    var nota = retiro
      ? 'Preparamos y dejamos tu paquete en un plazo de 2 días hábiles. Cuando llegue a tu Punto Blue, retíralo con tu RUT. Los tiempos son estimados.'
      : 'Preparamos y dejamos tu paquete en el courier en un plazo de 2 días hábiles. Los tiempos de entrega son estimados.';

    app.innerHTML = '<div class="sg-card">' + head + progress +
      (rows ? '<div class="sg-info">' + rows + '</div>' : '') + track +
      (!cancelled && !pendingPay && !digitalOnly ? '<p class="sg-note">' + esc(nota) + '</p>' : '') +
      '<div style="margin-top:20px"><a class="sg-btn ghost" href="seguimiento.html"><i data-lucide="search"></i> Buscar otra orden</a></div>' +
    '</div>' +
    (showDl ? downloadsCardHTML() : '');
    icons();
    if (showDl) wireDownloads(d.order);
  }

  async function load(code) {
    app.innerHTML = '<div class="sg-card sg-state"><i data-lucide="loader"></i><h2>Buscando tu pedido…</h2></div>';
    icons();
    try {
      var res = await fetch('/api/order/status?order=' + encodeURIComponent(code));
      var d = await res.json().catch(function () { return null; });
      if (!res.ok || !d || !d.ok) { renderSearch((d && d.error) || 'No encontramos esa orden. Revisa el número.'); return; }
      renderOrder(d);
    } catch (e) {
      renderSearch('No pudimos consultar el estado. Reintenta en unos segundos.');
    }
  }

  var code = (new URLSearchParams(location.search).get('order') || '').trim().toUpperCase();
  if (/^BQ-[A-Z0-9]{4,}$/.test(code)) load(code);
  else renderSearch('');
})();
