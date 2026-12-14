/* ============================================================================
   Zona de familias — lógica del cliente (sin framework).
   El estado de la edición llega inyectado por el servidor en window.__FAM__.
   El contenido se renderiza desde /media/<edición>/manifest.json (protegido).
   El código de acceso nunca vive aquí.
   ============================================================================ */
(function () {
  'use strict';
  var FAM = window.__FAM__ || null;             // { edition, authed, closed } o null (genérico)
  var edition = FAM && FAM.edition ? FAM.edition : null;
  var editionId = edition ? edition.id : null;

  var $ = function (s, r) { return (r || document).querySelector(s); };
  function esc(s) { var d = document.createElement('div'); d.textContent = s == null ? '' : s; return d.innerHTML; }
  function show(view) {
    ['view-access', 'view-closed', 'view-gallery'].forEach(function (id) {
      var n = document.getElementById(id); if (n) n.hidden = (id !== view);
    });
  }
  function mediaUrl(path, download) {
    return '/media/' + editionId + '/' + String(path).split('/').map(encodeURIComponent).join('/') + (download ? '?download=1' : '');
  }

  // ----------------------------------------------------------------- Router
  function boot() {
    if (FAM && FAM.closed) { show('view-closed'); return; }
    if (FAM && FAM.authed) { show('view-gallery'); initGallery(); return; }
    show('view-access'); initAccess();
  }

  // ----------------------------------------------------------------- Acceso
  function initAccess() {
    var title = $('#access-title'), sub = $('#access-sub');
    if (edition) { title.textContent = 'Zona de familias'; sub.textContent = edition.title; }
    else { title.textContent = 'Ingresa a la zona de tu taller'; sub.textContent = 'Este espacio es solo para las familias del taller. Ingresa el código que te enviamos por WhatsApp.'; }

    try {
      if (new URLSearchParams(location.search).get('sesion') === 'inactividad') {
        var note = $('#access-note');
        if (note) { note.textContent = 'Tu sesión se cerró por inactividad. Ingresa el código para volver a entrar.'; note.hidden = false; }
      }
    } catch (e) {}

    var form = $('#access-form'), input = $('#code'), btn = $('#access-btn'), err = $('#access-error');
    input.focus();
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var code = input.value.trim();
      err.hidden = true;
      if (!code) { err.textContent = 'Escribe el código que te enviamos.'; err.hidden = false; return; }
      btn.disabled = true; btn.textContent = 'Entrando…';
      var body = { code: code }; if (editionId) body.edition = editionId;
      fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
        .then(function (r) { return r.json().then(function (d) { return { status: r.status, d: d }; }); })
        .then(function (res) {
          if (res.d && res.d.ok) { window.location.href = res.d.redirect; return; }
          err.textContent = (res.d && res.d.message) || 'No pudimos validar el código.';
          err.hidden = false; btn.disabled = false; btn.textContent = 'Entrar';
        })
        .catch(function () { err.textContent = 'Hubo un problema de conexión. Intenta de nuevo.'; err.hidden = false; btn.disabled = false; btn.textContent = 'Entrar'; });
    });
  }

  // ----------------------------------------------------------------- Galería
  function initGallery() {
    $('#gallery-title').textContent = edition.title;
    document.title = 'Zona de familias · ' + edition.title + ' — BlackQuack';
    setupSession();
    setupReviewBanner();
    setupModalInfra();
    fetch(mediaUrl('manifest.json'), { credentials: 'same-origin' })
      .then(function (r) { if (!r.ok) throw new Error('manifest'); return r.json(); })
      .then(renderManifest)
      .catch(function () {
        $('#videos-grid').innerHTML = '<p class="muted">No pudimos cargar el material. Recarga la página o escríbenos a contacto@blackquack.cl.</p>';
      });
  }

  // --------------------------------------------------- Sesión (salir / inactividad)
  var IDLE_MS = 30 * 60 * 1000;   // cierra la sesión tras 30 min sin actividad
  var idleTimer = null, loggingOut = false;

  function logout(reason) {
    if (loggingOut) return;
    loggingOut = true;
    var body = editionId ? JSON.stringify({ edition: editionId }) : '{}';
    var dest = '/familias/' + editionId + '/' + (reason === 'idle' ? '?sesion=inactividad' : '');
    fetch('/api/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body, credentials: 'same-origin' })
      .catch(function () {})
      .then(function () { window.location.href = dest; });
  }

  function setupSession() {
    var btn = $('#logout-btn');
    if (btn) btn.addEventListener('click', function () { logout('manual'); });
    function resetIdle() { if (idleTimer) clearTimeout(idleTimer); idleTimer = setTimeout(function () { logout('idle'); }, IDLE_MS); }
    ['mousedown', 'keydown', 'scroll', 'touchstart', 'click', 'mousemove'].forEach(function (ev) {
      document.addEventListener(ev, resetIdle, { passive: true });
    });
    resetIdle();
  }

  function setupReviewBanner() {
    var url = edition.reviewUrl;
    var banner = $('#review-banner'), footerLink = $('#footer-review');
    if (!url) return;
    $('#review-link').href = url;
    footerLink.href = url; footerLink.hidden = false;
    if (sessionStorage.getItem('fam_review_closed_' + editionId) !== '1') banner.hidden = false;
    $('#review-close').addEventListener('click', function () {
      banner.hidden = true; sessionStorage.setItem('fam_review_closed_' + editionId, '1');
    });
  }

  function renderManifest(m) {
    renderVideos(m.videos || []);
    renderAlbums(m.albums || [], m.allPhotosZip);
    setupSurvey();
  }

  function renderVideos(videos) {
    var grid = $('#videos-grid');
    if (!videos.length) { grid.innerHTML = '<p class="muted">Aún no hay videos.</p>'; return; }
    grid.innerHTML = '';
    videos.forEach(function (v) {
      var card = document.createElement('article'); card.className = 'card';
      card.innerHTML =
        '<button class="card-media" aria-label="Reproducir ' + esc(v.title) + '">' +
          (v.poster ? '<img src="' + mediaUrl(v.poster) + '" alt="Miniatura de ' + esc(v.title) + '" loading="lazy">' : '') +
          '<span class="card-play"><span>▶</span></span>' +
          (v.duration ? '<span class="card-badge">' + esc(v.duration) + '</span>' : '') +
        '</button>' +
        '<div class="card-body">' +
          '<p class="card-title">' + esc(v.title) + '</p>' +
          '<p class="card-meta">' + esc(v.duration || '') + (v.originalSizeLabel ? ' · ' + esc(v.originalSizeLabel) : '') + '</p>' +
        '</div>';
      card.querySelector('.card-media').addEventListener('click', function () { openVideo(v); });
      grid.appendChild(card);
    });
  }

  function renderAlbums(albums, allZip) {
    ALL_ZIP = allZip || null;
    var grid = $('#albums-grid');
    if (!albums.length) { grid.innerHTML = '<p class="muted">Aún no hay fotos.</p>'; return; }
    grid.innerHTML = '';
    albums.forEach(function (al) {
      var card = document.createElement('article'); card.className = 'card';
      card.innerHTML =
        '<button class="card-media" aria-label="Abrir álbum ' + esc(al.title) + '">' +
          (al.cover ? '<img src="' + mediaUrl(al.cover) + '" alt="Portada del álbum ' + esc(al.title) + '" loading="lazy">' : '') +
          '<span class="card-count">' + al.count + ' fotos</span>' +
        '</button>' +
        '<div class="card-body"><p class="card-title">' + esc(al.title) + '</p></div>';
      card.querySelector('.card-media').addEventListener('click', function () { openAlbum(al, allZip); });
      grid.appendChild(card);
    });
  }

  // ----------------------------------------------------------------- Modales (infra)
  var openStack = [];
  function setupModalInfra() {
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && openStack.length) { closeModal(openStack[openStack.length - 1]); }
    });
    Array.prototype.forEach.call(document.querySelectorAll('.modal [data-close]'), function (b) {
      b.addEventListener('click', function () { var m = b.closest('.modal'); if (m) closeModal(m); });
    });
  }
  function openModal(m) {
    m._lastFocus = document.activeElement;
    // z-index incremental: un modal abierto sobre otro (p. ej. el lightbox sobre el álbum)
    // queda siempre encima, sin depender del orden en el DOM.
    m.style.zIndex = 100 + openStack.length * 10;
    m.hidden = false; document.body.classList.add('modal-open');
    openStack.push(m);
    var f = m.querySelector('.modal-close'); if (f) f.focus();
  }
  function closeModal(m) {
    m.hidden = true; m.style.zIndex = '';
    openStack = openStack.filter(function (x) { return x !== m; });
    if (!openStack.length) document.body.classList.remove('modal-open');
    if (m.id === 'video-modal') { var vid = $('#vm-video'); vid.pause(); vid.removeAttribute('src'); vid.load(); }
    if (m._lastFocus && m._lastFocus.focus) m._lastFocus.focus();
  }

  // ----------------------------------------------------------------- Video
  function openVideo(v) {
    var m = $('#video-modal');
    $('#vm-title').textContent = v.title;
    var vid = $('#vm-video');
    vid.poster = v.poster ? mediaUrl(v.poster) : '';
    vid.src = mediaUrl(v.web);
    var dl = $('#vm-download');
    dl.href = mediaUrl(v.original, true);
    dl.textContent = 'Descargar (calidad original' + (v.originalSizeLabel ? ', ' + v.originalSizeLabel : '') + ')';
    openModal(m);
  }

  // ----------------------------------------------------------------- Álbum + Lightbox
  var lb = { photos: [], i: 0, album: null };
  var ALL_ZIP = null;   // zip global ("todas las fotos"), si el manifest lo trae
  function openAlbum(al, allZip) {
    var m = $('#album-modal');
    $('#am-title').textContent = al.title;
    var zip = $('#am-zip');
    var zipPath = al.zip || (allZip && allZip.path);
    if (zipPath) {
      zip.hidden = false; zip.href = mediaUrl(zipPath, true);
      zip.textContent = 'Descargar álbum (zip' + (al.zipSizeLabel ? ', ' + al.zipSizeLabel : '') + ')';
    } else { zip.hidden = true; }
    var grid = $('#album-grid'); grid.innerHTML = '';
    (al.photos || []).forEach(function (p, idx) {
      var b = document.createElement('button');
      b.setAttribute('aria-label', 'Abrir foto ' + (idx + 1) + ' de ' + al.count);
      b.innerHTML = '<img src="' + mediaUrl(p.thumb) + '" alt="" loading="lazy">';
      b.addEventListener('click', function () { openLightbox(al, idx); });
      grid.appendChild(b);
    });
    openModal(m);
  }

  function openLightbox(al, idx) {
    lb.photos = al.photos || []; lb.i = idx; lb.album = al;
    renderLightbox();
    openModal($('#lightbox'));
  }
  function renderLightbox() {
    var p = lb.photos[lb.i]; if (!p) return;
    var img = $('#lb-img');
    img.src = mediaUrl(p.view);
    img.alt = 'Foto ' + (lb.i + 1) + ' de ' + lb.photos.length + (lb.album ? ' — ' + lb.album.title : '');
    $('#lb-download').href = mediaUrl(p.full, true);
    // Descargar el álbum/zip completo también desde la foto individual.
    var zipPath = (lb.album && lb.album.zip) || (ALL_ZIP && ALL_ZIP.path);
    var zipLabel = (lb.album && lb.album.zipSizeLabel) || (ALL_ZIP && ALL_ZIP.sizeLabel);
    var zbtn = $('#lb-zip');
    if (zipPath) {
      zbtn.hidden = false; zbtn.href = mediaUrl(zipPath, true);
      zbtn.textContent = 'Descargar álbum (zip' + (zipLabel ? ', ' + zipLabel : '') + ')';
    } else { zbtn.hidden = true; }
    $('#lb-prev').style.visibility = lb.photos.length > 1 ? 'visible' : 'hidden';
    $('#lb-next').style.visibility = lb.photos.length > 1 ? 'visible' : 'hidden';
  }
  function lbStep(d) { lb.i = (lb.i + d + lb.photos.length) % lb.photos.length; renderLightbox(); }
  $('#lb-prev').addEventListener('click', function () { lbStep(-1); });
  $('#lb-next').addEventListener('click', function () { lbStep(1); });
  document.addEventListener('keydown', function (e) {
    if ($('#lightbox').hidden) return;
    if (e.key === 'ArrowLeft') lbStep(-1);
    else if (e.key === 'ArrowRight') lbStep(1);
  });
  // swipe táctil
  (function () {
    var x0 = null;
    var fig = $('#lb-img');
    fig.addEventListener('touchstart', function (e) { x0 = e.touches[0].clientX; }, { passive: true });
    fig.addEventListener('touchend', function (e) {
      if (x0 === null) return; var dx = e.changedTouches[0].clientX - x0;
      if (Math.abs(dx) > 45) lbStep(dx < 0 ? 1 : -1); x0 = null;
    }, { passive: true });
  })();

  // ----------------------------------------------------------------- Encuesta
  // Habilidades que el taller fomenta (el padre/madre elige hasta 3).
  // Esta lista DEBE coincidir con la whitelist de functions/api/survey.js.
  var SKILLS = [
    ['Creatividad', '🎨'],
    ['Imaginación y contar historias', '📖'],
    ['Trabajo en equipo', '🤝'],
    ['Paciencia y perseverancia', '🧩'],
    ['Concentración y foco', '🎯'],
    ['Confianza en sí mismo/a', '🌟'],
    ['Resolución de problemas', '💡'],
    ['Crear con tecnología (no solo ver pantallas)', '🎬']
  ];
  var SKILLS_MAX = 3;
  var SATIS = [['1', '😣', 'Muy mal'], ['2', '🙁', 'Mal'], ['3', '😐', 'Normal'], ['4', '🙂', 'Bien'], ['5', '😄', '¡Genial!']];
  var draftKey, doneKey;

  function setupSurvey() {
    draftKey = 'fam_survey_draft_' + editionId; doneKey = 'fam_survey_' + editionId;
    var block = $('#survey-block');
    block.hidden = false;
    if (sessionStorage.getItem(doneKey) === 'done') { $('#survey-open').hidden = true; $('#survey-done-note').hidden = false; }
    buildSurveyForm();
    $('#survey-open').addEventListener('click', openSurvey);
    $('#footer-survey').addEventListener('click', function (e) { e.preventDefault(); openSurvey(); });
    var reviewSurvey = $('#review-survey'); if (reviewSurvey) reviewSurvey.addEventListener('click', openSurvey);
    $('#survey-back').addEventListener('click', function () { closeModal($('#survey-modal')); });
  }

  // Talleres de esta edición. Lista fija (reemplaza a los cursos por nivel);
  // es la fuente de verdad aquí, no `edition.courses` del KV.
  var TALLERES = ['Taller 2 - Pewén', 'Taller 2 - Antillanca', 'Taller 3 - Coyam', 'Taller 3 - Antumapu'];
  function courseOptions() {
    return '<option value="">—</option>' + TALLERES.map(function (c) { return '<option value="' + esc(c) + '">' + esc(c) + '</option>'; }).join('');
  }

  function qHead(num, text, hint) {
    return '<span class="q-num" aria-hidden="true">' + num + '</span>' +
      '<span class="q-text">' + text + '</span>' +
      (hint ? '<span class="q-hint">' + hint + '</span>' : '');
  }

  function buildSurveyForm() {
    var f = $('#survey-form');
    var satis = SATIS.map(function (s) {
      return '<label class="opt satis"><input type="radio" name="satisfaccion" value="' + s[0] + '">' +
        '<span class="satis-emoji" aria-hidden="true">' + s[1] + '</span>' +
        '<span class="satis-label">' + esc(s[2]) + '</span></label>';
    }).join('');
    var skills = SKILLS.map(function (s) {
      return '<label class="opt chip"><input type="checkbox" name="habilidades" value="' + esc(s[0]) + '">' +
        '<span class="chip-emoji" aria-hidden="true">' + s[1] + '</span>' +
        '<span class="chip-text">' + esc(s[0]) + '</span></label>';
    }).join('');
    var rec = '';
    for (var n = 0; n <= 10; n++) {
      rec += '<label class="opt nps" style="--h:' + Math.round(n / 10 * 125) + '">' +
        '<input type="radio" name="recomendacion" value="' + n + '"><span>' + n + '</span></label>';
    }

    f.innerHTML =
      '<p class="survey-intro">Son 6 preguntas y toma no más de 3 minutos. Es anónima. 💛</p>' +

      '<fieldset class="q"><legend class="q-label">' + qHead(1, 'Taller de tu hijo/a') + '</legend>' +
        '<select id="q-curso" name="curso" aria-label="Taller de tu hijo/a">' + courseOptions() + '</select></fieldset>' +

      '<fieldset class="q"><legend class="q-label">' + qHead(2, '¿Cómo lo pasaron en el taller?', 'Tu impresión general. <span class="req">*</span>') + '</legend>' +
        '<div class="satis-row">' + satis + '</div>' +
        '<p class="field-error" data-err="satisfaccion" hidden>Elige una carita para seguir.</p></fieldset>' +

      '<fieldset class="q"><legend class="q-label">' + qHead(3, '¿Qué habilidades crees que el taller fomentó más?', 'Elige hasta <strong>3</strong>, las más importantes. <span class="req">*</span>') + '</legend>' +
        '<div class="chip-row" id="skills-row">' + skills + '</div>' +
        '<p class="chip-counter" id="skills-counter" aria-live="polite"></p>' +
        '<p class="field-error" data-err="habilidades" hidden>Elige al menos una habilidad.</p></fieldset>' +

      '<fieldset class="q"><legend class="q-label">' + qHead(4, '¿Recomendarías el taller a otra familia?', 'Del 0 al 10.') + '</legend>' +
        '<div class="nps-row">' + rec + '</div>' +
        '<div class="scale-ends"><span>😕 Para nada</span><span>¡Feliz! 🤩</span></div></fieldset>' +

      '<fieldset class="q"><legend class="q-label">' + qHead(5, '¿Quisieras destacar o explicar lo que más te gustó del taller?', 'Opcional, lo que quieras contarnos.') + '</legend>' +
        '<textarea id="q-destacado" name="destacado" maxlength="1000" placeholder="Escribe aquí (opcional)…"></textarea></fieldset>' +

      '<fieldset class="q"><legend class="q-label">' + qHead(6, '¿Qué mejorarías del taller?', 'Opcional, lo que quieras contarnos.') + '</legend>' +
        '<textarea id="q-mejoraria" name="mejoraria" maxlength="1000" placeholder="Escribe aquí (opcional)…"></textarea></fieldset>' +

      '<div class="survey-actions"><button class="btn block" type="submit">Enviar respuestas</button>' +
        '<p class="survey-fineprint muted">No guardamos tu nombre ni datos del niño/a.</p></div>';

    restoreDraft();
    f.addEventListener('input', onSurveyInput);
    f.addEventListener('submit', submitSurvey);
    enforceSkillLimit();
  }

  // Limita a SKILLS_MAX la cantidad de habilidades marcadas y actualiza el contador.
  function enforceSkillLimit() {
    var boxes = $('#survey-form').querySelectorAll('input[name="habilidades"]');
    var checked = 0;
    Array.prototype.forEach.call(boxes, function (b) { if (b.checked) checked++; });
    var atMax = checked >= SKILLS_MAX;
    Array.prototype.forEach.call(boxes, function (b) {
      b.disabled = atMax && !b.checked;
      b.closest('.chip').classList.toggle('is-disabled', b.disabled);
    });
    var counter = $('#skills-counter');
    if (counter) {
      counter.textContent = checked ? checked + ' de ' + SKILLS_MAX + ' elegidas' + (atMax ? ' · ¡listo!' : '') : 'Puedes elegir hasta ' + SKILLS_MAX;
      counter.classList.toggle('is-full', atMax);
    }
  }

  function onSurveyInput() { enforceSkillLimit(); saveDraft(); updateProgress(); }

  function readSurvey() {
    var f = $('#survey-form');
    var fd = new FormData(f);
    return {
      curso: fd.get('curso') || '',
      satisfaccion: fd.get('satisfaccion') || '',
      habilidades: fd.getAll('habilidades'),
      recomendacion: fd.get('recomendacion') || '',
      destacado: fd.get('destacado') || '',
      mejoraria: fd.get('mejoraria') || ''
    };
  }
  function saveDraft() { try { sessionStorage.setItem(draftKey, JSON.stringify(readSurvey())); } catch (e) {} }
  function restoreDraft() {
    var raw; try { raw = JSON.parse(sessionStorage.getItem(draftKey) || 'null'); } catch (e) { raw = null; }
    if (!raw) return;
    var f = $('#survey-form');
    if (raw.curso) f.querySelector('[name="curso"]').value = raw.curso;
    setRadio(f, 'satisfaccion', raw.satisfaccion);
    setRadio(f, 'recomendacion', raw.recomendacion);
    (raw.habilidades || []).slice(0, SKILLS_MAX).forEach(function (c) {
      var n = f.querySelector('input[name="habilidades"][value="' + cssEsc(c) + '"]'); if (n) n.checked = true;
    });
    if (raw.destacado) f.querySelector('[name="destacado"]').value = raw.destacado;
    if (raw.mejoraria) f.querySelector('[name="mejoraria"]').value = raw.mejoraria;
  }
  function setRadio(f, name, val) { if (!val && val !== 0) return; var n = f.querySelector('input[name="' + name + '"][value="' + cssEsc(val) + '"]'); if (n) n.checked = true; }
  function cssEsc(v) { return String(v).replace(/"/g, '\\"'); }

  function updateProgress() {
    var a = readSurvey();
    var answered = [a.curso, a.satisfaccion, (a.habilidades.length ? '1' : ''), a.recomendacion, a.destacado, a.mejoraria].filter(Boolean).length;
    $('#survey-bar').style.width = Math.round(answered / 6 * 100) + '%';
  }

  function openSurvey() {
    $('#survey-form').hidden = false; $('#survey-thanks').hidden = true;
    openModal($('#survey-modal')); updateProgress();
  }

  function submitSurvey(e) {
    e.preventDefault();
    var f = $('#survey-form');
    var a = readSurvey();
    var ok = true;
    toggleErr(f, 'satisfaccion', !a.satisfaccion); if (!a.satisfaccion) ok = false;
    toggleErr(f, 'habilidades', !a.habilidades.length); if (!a.habilidades.length) ok = false;
    if (!ok) { var firstErr = f.querySelector('.field-error:not([hidden])'); if (firstErr) firstErr.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }

    var btn = f.querySelector('button[type="submit"]'); btn.disabled = true; btn.textContent = 'Enviando…';
    var payload = { edition: editionId, answers: {
      curso: a.curso, satisfaccion: Number(a.satisfaccion),
      habilidades: a.habilidades.slice(0, SKILLS_MAX),
      recomendacion: a.recomendacion === '' ? null : Number(a.recomendacion),
      destacado: a.destacado, mejoraria: a.mejoraria
    } };
    fetch('/api/survey', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify(payload) })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (!d.ok) throw new Error('fail');
        sessionStorage.setItem(doneKey, 'done'); sessionStorage.removeItem(draftKey);
        $('#survey-form').hidden = true; $('#survey-thanks').hidden = false;
        $('#survey-open').hidden = true; $('#survey-done-note').hidden = false;
        $('#survey-bar').style.width = '100%';
      })
      .catch(function () { btn.disabled = false; btn.textContent = 'Enviar respuestas'; alert('No pudimos enviar la encuesta. Intenta de nuevo en un momento.'); });
  }
  function toggleErr(f, name, on) { var n = f.querySelector('[data-err="' + name + '"]'); if (n) n.hidden = !on; }

  boot();
})();
