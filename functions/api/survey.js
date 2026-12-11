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
  const inscribiria = str(a.inscribiria, 20);
  if (!['Sí', 'Tal vez', 'No'].includes(inscribiria)) return json({ ok: false, error: 'inscribiria' }, 400);

  // Opcionales (saneadas).
  const cambiosAll = ['Paciencia', 'Creatividad', 'Trabajo en equipo', 'Confianza para mostrar su trabajo', 'Interés por crear en vez de solo ver pantallas', 'Otro'];
  const cambios = Array.isArray(a.cambios) ? a.cambios.filter((c) => cambiosAll.includes(c)) : [];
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
    cambios,
    cambiosOtro: cambios.includes('Otro') ? (str(a.cambiosOtro, 200) || null) : null,
    inscribiria,
    recomendacion,
    mejoraria: str(a.mejoraria, 1000) || null,
  };

  const rand = crypto.randomUUID().slice(0, 8);
  const key = `${editionId}/survey/${record.submittedAt.replace(/[:.]/g, '-')}-${rand}.json`;
  await env.BUCKET.put(key, JSON.stringify(record), { httpMetadata: { contentType: 'application/json' } });

  return json({ ok: true });
}
