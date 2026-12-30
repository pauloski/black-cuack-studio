/* Testimonios: trae /api/testimonials (Sanity, cacheado en el edge) y pinta las
   tarjetas en #testiGrid. Si no hay testimonios o falla, la sección #testimonios
   queda oculta. Reutilizable en cualquier página con esos dos elementos
   (home, talleres, zona de familias). */
(function () {
  var sec = document.getElementById('testimonios');
  var grid = document.getElementById('testiGrid');
  if (!sec || !grid) return;
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function stars(n) {
    var h = '';
    for (var i = 1; i <= 5; i++) h += '<span class="' + (i <= n ? 'on' : 'off') + '">\u2605</span>';
    return h;
  }
  fetch('/api/testimonials').then(function (r) { return r.json(); }).then(function (d) {
    var list = (d && d.testimonials) || [];
    if (!list.length) return;
    grid.innerHTML = list.map(function (t) {
      var ini = (t.nombre || '?').trim().charAt(0).toUpperCase();
      var av = t.avatar
        ? '<img class="testi-av" src="' + esc(t.avatar) + '?w=88&h=88&fit=crop&auto=format" alt="' + esc(t.nombre) + '" loading="lazy">'
        : '<span class="testi-ini">' + esc(ini) + '</span>';
      var meta = [t.rol, t.fuente].filter(Boolean).map(esc).join(' \u00b7 ');
      return '<article class="testi-card">' +
        '<div class="testi-stars">' + stars(t.rating) + '</div>' +
        '<p class="testi-text">\u201c' + esc(t.texto) + '\u201d</p>' +
        '<div class="testi-person">' + av +
          '<div><b>' + esc(t.nombre) + '</b>' + (meta ? '<span>' + meta + '</span>' : '') + '</div>' +
        '</div>' +
      '</article>';
    }).join('');
    sec.hidden = false;
  }).catch(function () {});
})();
