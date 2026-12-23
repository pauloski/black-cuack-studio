/* /api/pagos/admin/taller   (header x-admin-secret)

   GET                                   → lista de talleres (con nº apoderados)
   POST { op:'save', id?, nombre, mes_inicio, mes_fin, monto, activo? }
   POST { op:'duplicate', id, nombre, mes_inicio, mes_fin, monto? }  → nuevo taller copiando la lista de apoderados+alumnos (sin cobros)
   POST { op:'delete', id }              → elimina taller + sus apoderados, alumnos y cobros */

import { json } from '../../../_lib/flow.js';
import { requireAdmin } from '../../../_lib/admin-auth.js';
import { listTalleres, getTaller, upsertApoderado, slug, periodRange, PERIODO_RE } from '../../../_lib/pagos.js';

function validRange(a, b) {
  return PERIODO_RE.test(a) && PERIODO_RE.test(b) && periodRange(a, b).length > 0;
}

export async function onRequest({ request, env }) {
  if (!env.ORDERS_DB) return json({ error: 'D1 no disponible.' }, 503);
  const denied = requireAdmin(request, env);
  if (denied) return denied;
  const db = env.ORDERS_DB;

  if (request.method === 'GET') {
    const talleres = await listTalleres(db);
    const out = [];
    for (const t of talleres) {
      const c = await db.prepare('SELECT COUNT(*) AS n FROM apoderados WHERE taller_id = ?').bind(t.id).first();
      out.push({ ...t, nApoderados: c?.n || 0, meses: periodRange(t.mes_inicio, t.mes_fin).length });
    }
    return json({ ok: true, talleres: out });
  }

  if (request.method !== 'POST') return json({ error: 'Método no permitido.' }, 405);

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'JSON inválido.' }, 400);
  }
  const op = String(body?.op || 'save');
  const now = new Date().toISOString();

  if (op === 'delete') {
    const id = String(body?.id || '');
    if (!id) return json({ error: 'Falta id.' }, 400);
    await db.batch([
      db.prepare('DELETE FROM cobros WHERE taller_id = ?').bind(id),
      db.prepare('DELETE FROM alumnos WHERE apoderado_id IN (SELECT id FROM apoderados WHERE taller_id = ?)').bind(id),
      db.prepare('DELETE FROM apoderados WHERE taller_id = ?').bind(id),
      db.prepare('DELETE FROM talleres WHERE id = ?').bind(id),
    ]);
    return json({ ok: true });
  }

  // Validación común para save / duplicate.
  const nombre = String(body?.nombre || '').trim();
  const mesI = String(body?.mes_inicio || '').trim();
  const mesF = String(body?.mes_fin || '').trim();
  if (!nombre) return json({ error: 'Falta el nombre del taller.' }, 400);
  if (!validRange(mesI, mesF)) return json({ error: 'Rango de meses inválido (usa YYYY-MM, inicio ≤ fin).' }, 400);

  if (op === 'duplicate') {
    const srcId = String(body?.id || '');
    const src = await getTaller(db, srcId);
    if (!src) return json({ error: 'Taller origen no encontrado.' }, 404);
    const monto = Math.round(Number(body?.monto ?? src.monto));
    if (!(monto >= 350)) return json({ error: 'El monto debe ser ≥ 350.' }, 400);

    const newId = await freshId(db, nombre);
    const diaV = clampDia(body?.dia_vencimiento ?? src.dia_vencimiento);
    await db.prepare('INSERT INTO talleres (id, nombre, mes_inicio, mes_fin, monto, dia_vencimiento, activo, created_at) VALUES (?,?,?,?,?,?,1,?)')
      .bind(newId, nombre, mesI, mesF, monto, diaV, now).run();

    // Copiar apoderados + alumnos del origen (sin cobros).
    const aps = (await db.prepare('SELECT * FROM apoderados WHERE taller_id = ?').bind(srcId).all()).results || [];
    let copiados = 0;
    for (const ap of aps) {
      const alumnos = (await db.prepare('SELECT nombre, curso, activo FROM alumnos WHERE apoderado_id = ?').bind(ap.id).all()).results || [];
      await upsertApoderado(db, {
        taller_id: newId, nombre: ap.nombre, email: ap.email, telefono: ap.telefono, rut: ap.rut, activo: ap.activo,
        alumnos: alumnos.map((a) => ({ nombre: a.nombre, curso: a.curso })),
      });
      copiados++;
    }
    return json({ ok: true, id: newId, apoderados: copiados });
  }

  // save (crear o actualizar)
  const monto = Math.round(Number(body?.monto));
  if (!(monto >= 350)) return json({ error: 'El monto (mensualidad) debe ser ≥ 350.' }, 400);
  const diaV = clampDia(body?.dia_vencimiento);
  const id = String(body?.id || '').trim() || (await freshId(db, nombre));
  const activo = body?.activo === false ? 0 : 1;
  await db.prepare(
    `INSERT INTO talleres (id, nombre, mes_inicio, mes_fin, monto, dia_vencimiento, activo, created_at)
     VALUES (?,?,?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET nombre=excluded.nombre, mes_inicio=excluded.mes_inicio,
       mes_fin=excluded.mes_fin, monto=excluded.monto, dia_vencimiento=excluded.dia_vencimiento, activo=excluded.activo`
  ).bind(id, nombre, mesI, mesF, monto, diaV, activo, now).run();
  return json({ ok: true, id });
}

// Día de vencimiento válido (1–28 para que exista en todos los meses).
function clampDia(v) {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(Math.max(n, 1), 28) : 5;
}

// Genera un id de taller único a partir del nombre.
async function freshId(db, nombre) {
  const base = slug(nombre);
  let id = base;
  let i = 2;
  while (await getTaller(db, id)) id = base + '-' + i++;
  return id;
}
