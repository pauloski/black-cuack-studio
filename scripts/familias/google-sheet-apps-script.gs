/* ============================================================================
   Espejo de la encuesta de familias → Google Sheets
   ----------------------------------------------------------------------------
   Este código vive DENTRO de una hoja de cálculo de Google (Apps Script), NO en
   Cloudflare. Recibe cada respuesta desde functions/api/survey.js y agrega una
   fila. R2 sigue siendo la fuente de verdad; esto es solo un espejo cómodo.

   ── Instalación (una sola vez) ──────────────────────────────────────────────
   1. Crea una hoja de cálculo nueva en Google Sheets (la que será el registro).
   2. Menú  Extensiones → Apps Script.
   3. Borra el contenido de Code.gs y pega TODO este archivo.
   4. Cambia SECRET por un valor largo y aleatorio (p. ej. el de `openssl rand -hex 24`).
      Debe ser el MISMO que pongas en Cloudflare como SHEETS_WEBHOOK_SECRET.
   5. Implementar → Nueva implementación → tipo «Aplicación web».
        - Ejecutar como:  Yo (tu cuenta).
        - Quién tiene acceso:  Cualquier usuario.
      Copia la URL que termina en /exec  →  es tu SHEETS_WEBHOOK_URL.
   6. En Cloudflare Pages → Settings → Variables and Secrets, agrega:
        SHEETS_WEBHOOK_URL     = la URL /exec  (Secret)
        SHEETS_WEBHOOK_SECRET  = el mismo SECRET de abajo  (Secret)
      y vuelve a desplegar el sitio.

   Para probar: responde la encuesta y revisa que aparezca una fila nueva.
   Si cambias el código, crea una NUEVA implementación (o «Administrar
   implementaciones» → editar), porque la URL /exec apunta a una versión fija.
   ============================================================================ */

// ⚠️ Cámbialo y mantenlo en sincronía con SHEETS_WEBHOOK_SECRET de Cloudflare.
const SECRET = 'CAMBIA-ESTE-SECRETO';

const SHEET_NAME = 'Respuestas';
const HEADERS = ['submittedAt', 'edition', 'taller', 'satisfaccion', 'habilidades', 'recomendacion', 'destacado', 'mejoraria'];

function doPost(e) {
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (SECRET && body.secret !== SECRET) return out_({ ok: false, error: 'unauth' });

    const r = body.record || {};
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    let sh = ss.getSheetByName(SHEET_NAME) || ss.insertSheet(SHEET_NAME);
    if (sh.getLastRow() === 0) sh.appendRow(HEADERS);

    const hab = Array.isArray(r.habilidades) ? r.habilidades.join(' | ') : (r.habilidades || '');
    const rec = (r.recomendacion === null || r.recomendacion === undefined) ? '' : r.recomendacion;

    sh.appendRow([
      r.submittedAt || new Date().toISOString(),
      r.edition || '',
      r.curso || '',   // en el registro el campo se llama "curso"; es el taller.
      r.satisfaccion || '',
      hab,
      rec,
      r.destacado || '',
      r.mejoraria || '',
    ]);

    return out_({ ok: true });
  } catch (err) {
    return out_({ ok: false, error: String(err) });
  }
}

// Permite abrir la URL en el navegador para confirmar que está desplegada.
function doGet() {
  return out_({ ok: true, info: 'survey sheet webhook activo' });
}

function out_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
