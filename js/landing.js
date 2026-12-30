/* Cliente de las landings /l/<slug> (taller). El HTML lo pinta el servidor
   (functions/l/[slug].js); aquí va solo la interacción: repetidor de niños,
   envío de la reserva a /api/pagos/inscribir, contador de cupos y pantalla de
   éxito. La config viene en window.__BQ__. No-op si no hay formulario. */
(function () {
  'use strict';
  var BQ = window.__BQ__ || {};
  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  // ---- Contador de cupos ----
  function paintCupos() {
    var c = $('cupos'), ct = $('cupos-txt');
    if (!c || !ct) return;
    if (BQ.cuposLibres != null) {
      if (BQ.lleno || BQ.cuposLibres <= 0) { c.className = 'cupos full'; ct.textContent = 'Cupos agotados'; }
      else if (BQ.cuposLibres <= 3) { c.className = 'cupos low'; ct.textContent = '¡Últimos ' + BQ.cuposLibres + ' cupo' + (BQ.cuposLibres === 1 ? '' : 's') + '!'; }
      else { c.className = 'cupos'; ct.textContent = 'Quedan ' + BQ.cuposLibres + ' de ' + BQ.cupoMax + ' cupos'; }
    } else { ct.textContent = 'Cupos limitados'; }
  }
  paintCupos();

  // ---- Repetidor de niños ----
  var box = $('ninos');
  function row(i) {
    var d = document.createElement('div');
    d.className = 'nino';
    d.innerHTML =
      '<input type="text" class="n-nombre" placeholder="Nombre del niño/a" autocomplete="off">' +
      '<input type="number" class="n-edad" placeholder="Edad" min="1" max="17" inputmode="numeric">' +
      '<button type="button" class="n-del" aria-label="Quitar">×</button>';
    d.querySelector('.n-del').addEventListener('click', function () {
      if (box.querySelectorAll('.nino').length > 1) d.remove();
      else { d.querySelector('.n-nombre').value = ''; d.querySelector('.n-edad').value = ''; }
    });
    return d;
  }
  if (box) {
    box.appendChild(row(0));
    var add = $('addNino');
    if (add) add.addEventListener('click', function () {
      var max = BQ.cuposLibres != null ? BQ.cuposLibres : 10;
      if (box.querySelectorAll('.nino').length >= Math.max(1, max)) { showErr('No puedes inscribir más niños que cupos disponibles.'); return; }
      showErr(''); box.appendChild(row(0));
    });
  }

  function showErr(m) {
    var e = $('err'); if (!e) return;
    if (!m) { e.style.display = 'none'; return; }
    e.textContent = m; e.style.display = 'block';
    e.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function validEmail(s) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s); }

  // ---- Envío de la reserva ----
  var form = $('form');
  if (form) form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    showErr('');
    var nombre = ($('f-nombre').value || '').trim();
    var email = ($('f-email').value || '').trim();
    var telefono = ($('f-tel').value || '').trim();
    var rut = ($('f-rut').value || '').trim();
    var ninos = [];
    box.querySelectorAll('.nino').forEach(function (n) {
      var nm = (n.querySelector('.n-nombre').value || '').trim();
      var ed = (n.querySelector('.n-edad').value || '').trim();
      if (nm) ninos.push({ nombre: nm, edad: ed ? parseInt(ed, 10) : null });
    });
    if (!nombre) return showErr('Escribe el nombre del apoderado/a.');
    if (!validEmail(email)) return showErr('Escribe un correo válido.');
    if (!telefono) return showErr('Escribe un teléfono de contacto.');
    if (!rut) return showErr('Escribe el RUT del apoderado/a.');
    if (!ninos.length) return showErr('Agrega al menos un niño/a.');

    var btn = $('submit');
    btn.disabled = true; btn.textContent = 'Enviando…';

    fetch('/api/pagos/inscribir', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tallerId: BQ.tallerId, apoderado: { nombre: nombre, email: email, telefono: telefono, rut: rut }, ninos: ninos })
    }).then(function (r) { return r.json().then(function (j) { return { status: r.status, j: j }; }); })
      .then(function (res) {
        if (res.status === 200 && res.j.ok) {
          if (BQ.cuposLibres != null) { BQ.cuposLibres = Math.max(0, BQ.cuposLibres - ninos.length); if (BQ.cuposLibres <= 0) BQ.lleno = true; paintCupos(); }
          ['ctaRow', 'benefits', 'form-card'].forEach(function (id) { var el = $(id); if (el) el.style.display = 'none'; });
          var s = $('success'); if (s) { s.style.display = 'block'; s.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
        } else {
          btn.disabled = false; btn.textContent = BQ.ctaText || 'Reservar cupo';
          showErr(res.j.error || 'No pudimos guardar tu reserva. Inténtalo de nuevo.');
        }
      }).catch(function () {
        btn.disabled = false; btn.textContent = BQ.ctaText || 'Reservar cupo';
        showErr('Problema de conexión. Inténtalo de nuevo.');
      });
  });
})();
