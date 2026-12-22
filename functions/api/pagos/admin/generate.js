/* POST /api/pagos/admin/generate
   Header  x-admin-secret: <secreto>
   Body:   { periodo: "YYYY-MM" }   (default: mes actual, hora de Chile)

   Genera los cobros del periodo para apoderados activos con ≥1 alumno activo.
   Idempotente: si el mes ya se generó, NO re-cobra ni cambia el monto (congelado).
   El monto por alumno sale de MENSUALIDAD_CLP. En la Fase 2, el Worker cron llama
   a este mismo generatePeriodo() el día 1 de cada mes. */

import { json } from '../../../_lib/flow.js';
import { requireAdmin } from '../../../_lib/admin-auth.js';
import { generatePeriodo, currentPeriodo, mensualidadCLP, PERIODO_RE } from '../../../_lib/pagos.js';

export async function onRequest({ request, env }) {
  if (request.method !== 'POST') return json({ error: 'Método no permitido.' }, 405);
  if (!env.ORDERS_DB) return json({ error: 'D1 no disponible.' }, 503);

  const denied = requireAdmin(request, env);
  if (denied) return denied;

  const montoUnit = mensualidadCLP(env);
  if (!Number.isFinite(montoUnit)) {
    console.error('[pagos/admin/generate] MENSUALIDAD_CLP no configurada/ inválida.');
    return json({ error: 'Falta configurar MENSUALIDAD_CLP (monto de la mensualidad).' }, 503);
  }
  if (montoUnit < 350) return json({ error: 'MENSUALIDAD_CLP debe ser ≥ 350 (mínimo de Flow).' }, 400);

  let body = {};
  try {
    body = await request.json();
  } catch {
    /* body opcional */
  }
  const periodo = String(body?.periodo || '').trim() || currentPeriodo();
  if (!PERIODO_RE.test(periodo)) return json({ error: 'Periodo inválido (usa YYYY-MM).' }, 400);

  try {
    const r = await generatePeriodo(env.ORDERS_DB, periodo, montoUnit);
    return json({ ok: true, periodo, montoUnit, apoderados: r.candidatos });
  } catch (e) {
    console.error('[pagos/admin/generate]', e.message);
    return json({ error: 'No se pudieron generar los cobros.' }, 500);
  }
}
