/* Cliente de las landings /l/<slug> (producto). Toma el email, crea el pago en
   /api/checkout (carrito de 1 ítem) y redirige a Flow. La config viene en
   window.__BQ__ = { sku, ctaText }. No-op si no hay formulario de compra. */
(function () {
  'use strict';
  var BQ = window.__BQ__ || {};
  function $(id) { return document.getElementById(id); }
  var form = $('buyForm');
  if (!form || !BQ.sku) return;

  function showErr(m) {
    var e = $('buyErr'); if (!e) return;
    if (!m) { e.style.display = 'none'; return; }
    e.textContent = m; e.style.display = 'block';
  }
  function validEmail(s) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s); }

  form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    showErr('');
    var email = ($('buyEmail').value || '').trim();
    if (!validEmail(email)) return showErr('Escribe un correo válido: ahí te enviamos la descarga.');
    var btn = $('buyBtn');
    btn.disabled = true; btn.textContent = 'Redirigiendo…';
    fetch('/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email, items: [{ id: BQ.sku, qty: 1 }] })
    }).then(function (r) { return r.json().catch(function () { return null; }); })
      .then(function (d) {
        if (d && d.redirect) { location.href = d.redirect; return; }
        btn.disabled = false; btn.textContent = BQ.ctaText || 'Comprar';
        showErr((d && d.error) || 'No pudimos iniciar el pago. Inténtalo de nuevo.');
      }).catch(function () {
        btn.disabled = false; btn.textContent = BQ.ctaText || 'Comprar';
        showErr('Problema de conexión. Inténtalo de nuevo.');
      });
  });
})();
