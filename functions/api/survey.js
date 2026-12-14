/* ============================================================================
   POST /api/survey — { edition, answers }
   Encuesta anónima y opcional. Requiere cookie válida de la edición (solo
   familias con acceso). NO pide ni guarda nombre, email ni datos del niño/a.
   Cada respuesta se guarda como un JSON en R2: <edición>/survey/<fecha>-<rand>.json
   ============================================================================ */
import { getEdition, isOpen, cookieName, verifySession, parseCookies } from '../_lib/familias.js';

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });

const str = (v, max) => (typeof v === 'string' ? v : '').slice(0, max).trim();

export async function onRequestPost(context) {
  const { request, env } = context;
  if (!env.COOKIE_SECRET || !env.BUCKET) return json({ ok: false, error: 'config' }, 500);

  let body;
  try { body = await request.json(); } catch { return json({ ok: false, error: 'bad_request' }, 400); }
  const editionId = typeof body.edition === 'string' ? body.edition : '';
  const a = (body.answers && typeof body.answers === 'object') ? body.answers : {};

  const ed = await getEdition(env, editionId);
  if (!ed || !isOpen(ed)) return json({ ok: false, error: 'closed' }, 403);

  // Autorización: cookie válida de ESTA edición.
  const token = parseCookies(request)[cookieName(editionId)];
  if (!(await verifySession(env.COOKIE_SECRET, token, editionId))) return json({ ok: false, error: 'unauth' }, 401);

  // Validación de obligatorias.
  const satisfaccion = Number(a.satisfaccion);
  if (!(satisfaccion >= 1 && satisfaccion <= 5)) return json({ ok: false, error: 'satisfaccion' }, 400);

  // Habilidades: el padre/madre elige hasta 3. Whitelist = misma lista que familias/app.js (SKILLS).
  const SKILLS = [
    'Creatividad',
    'Imaginación y contar historias',
    'Trabajo en equipo',
    'Paciencia y perseverancia',
    'Concentración y foco',
    'Confianza en sí mismo/a',
    'Resolución de problemas',
    'Crear con tecnología (no solo ver pantallas)',
  ];
  const habilidades = Array.isArray(a.habilidades)
    ? [...new Set(a.habilidades.filter((h) => SKILLS.includes(h)))].slice(0, 3)
    : [];
  if (!habilidades.length) return json({ ok: false, error: 'habilidades' }, 400);

  // Opcional (saneada).
  let recomendacion = null;
  if (a.recomendacion !== null && a.recomendacion !== undefined && a.recomendacion !== '') {
    const n = Number(a.recomendacion);
    if (n >= 0 && n <= 10) recomendacion = Math.round(n);
  }

  const record = {
    edition: editionId,
    submittedAt: new Date().toISOString(),
    curso: str(a.curso, 60) || null,
    satisfaccion,
    habilidades,
    recomendacion,
    destacado: str(a.destacado, 1000) || null,
    mejoraria: str(a.mejoraria, 1000) || null,
  };

  const rand = crypto.randomUUID().slice(0, 8);
  const key = `${editionId}/survey/${record.submittedAt.replace(/[:.]/g, '-')}-${rand}.json`;
  await env.BUCKET.put(key, JSON.stringify(record), { httpMetadata: { contentType: 'application/json' } });

  // Espejo opcional a Google Sheets (best-effort): R2 es la fuente de verdad, así
  // que esto NO bloquea ni puede romper la respuesta. Si falla, la respuesta ya
  // quedó en R2 y el export por CSV sigue funcionando. Se activa solo si está
  // configurada la variable SHEETS_WEBHOOK_URL (un Web App de Google Apps Script).
  if (env.SHEETS_WEBHOOK_URL) {
    context.waitUntil(appendToSheet(env, record).catch(() => {}));
  }

  return json({ ok: true });
}

// Envía la respuesta a un Web App de Google Apps Script que agrega una fila al
// Sheet. El secreto compartido (opcional) evita que cualquiera escriba en la hoja.
async function appendToSheet(env, record) {
  await fetch(env.SHEETS_WEBHOOK_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ secret: env.SHEETS_WEBHOOK_SECRET || '', record }),
  });
}
