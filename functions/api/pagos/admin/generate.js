/* POST /api/pagos/admin/generate
   Header  x-admin-secret: <secreto>
   Body:   { taller: "<id>", periodo?: "YYYY-MM" }

   Genera cobros de un taller: si se pasa `periodo`, solo ese mes; si no, TODOS los
   meses del rango del taller. Para apoderados activos con ≥1 alumno activo. El
   monto por alumno es el del taller. Idempotente (no re-cobra meses ya generados).
   En la Fase 2 el Worker cron llama a generateTaller el día 1 de cada mes. */

import { json } from '../../../_lib/flow.js';
import { requireAdmin } from '../../../_lib/admin-auth.js';
import { generateTaller, getTaller, periodRange, PERIODO_RE } from '../../../_lib/pagos.js';

export async function onRequest({ request, env }) {
  if (request.method !== 'POST') return json({ error: 'Método no permitido.' }, 405);
  if (!env.ORDERS_DB) return json({ error: 'D1 no disponible.' }, 503);

  const denied = requireAdmin(request, env);
  if (denied) return denied;

  let body = {};
  try {
    body = await request.json();
  } catch {
    /* body opcional */
  }

  const tallerId = String(body?.taller || '').trim();
  if (!tallerId) return json({ error: 'Falta el taller.' }, 400);
  const taller = await getTaller(env.ORDERS_DB, tallerId);
  if (!taller) return json({ error: 'Taller no encontrado.' }, 404);
  if (!(Number(taller.monto) >= 350)) return json({ error: 'El monto del taller debe ser ≥ 350 (mínimo de Flow).' }, 400);

  const periodo = String(body?.periodo || '').trim();
  if (periodo) {
    if (!PERIODO_RE.test(periodo)) return json({ error: 'Periodo inválido (usa YYYY-MM).' }, 400);
    if (!periodRange(taller.mes_inicio, taller.mes_fin).includes(periodo)) {
      return json({ error: `Ese mes está fuera del rango del taller (${taller.mes_inicio} a ${taller.mes_fin}).` }, 400);
    }
  }

  try {
    const r = await generateTaller(env.ORDERS_DB, taller, periodo || null);
    return json({ ok: true, taller: taller.id, periodos: r.periodos, apoderados: r.apoderados });
  } catch (e) {
    console.error('[pagos/admin/generate]', e.message);
    return json({ error: 'No se pudieron generar los cobros.' }, 500);
  }
}
