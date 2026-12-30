/* /api/pagos/admin/taller   (header x-admin-secret)

   GET                                    → lista de talleres (con stats rápidas)
   GET ?id=<id>[&periodo=YYYY-MM][&filtro=all|pending|paid]
                                          → PÁGINA del taller: KPIs, roster de
                                            apoderados (con descuento/beca) y cobros del mes
   POST { op:'save', id?, nombre, mes_inicio, mes_fin, monto, dia_vencimiento?, acepta_beca?, activo? }
   POST { op:'duplicate', id, nombre, mes_inicio, mes_fin, monto?, dia_vencimiento? }
   POST { op:'delete', id }

   Los cobros se generan/actualizan AUTOMÁTICAMENTE al guardar (syncTaller). */

import { json } from '../../../_lib/flow.js';
import { requireAdmin } from '../../../_lib/admin-auth.js';
import {
  listTalleres, getTaller, slug, periodRange, periodLabel, PERIODO_RE, currentPeriodo,
  syncTaller, setMembership, signLink, pagoAlerta, formatRut,
  parseMensajes, renderPlantilla, waPhone, vencimientoISO, reminderSchedule, cuentaPhrase,
  normalizaSecuencia,
} from '../../../_lib/pagos.js';

const DAY = 86400000;
const diffDias = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / DAY);
const toDMY = (ymd) => { const [y, m, d] = String(ymd || '').split('-'); return d ? `${d}-${m}-${y}` : (ymd || ''); };
const fechaFromId = (id) => { const m = String(id || '').match(/:(\d{4}-\d{2}-\d{2})$/); return m ? m[1] : null; };

const validRange = (a, b) => PERIODO_RE.test(a) && PERIODO_RE.test(b) && periodRange(a, b).length > 0;
const clampDia = (v) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(Math.max(n, 1), 28) : 5; };

async function freshId(db, nombre) {
  const base = slug(nombre);
  let id = base, i = 2;
  while (await getTaller(db, id)) id = base + '-' + i++;
  return id;
}

export async function onRequest({ request, env }) {
  if (!env.ORDERS_DB) return json({ error: 'D1 no disponible.' }, 503);
  const denied = requireAdmin(request, env);
  if (denied) return denied;
  const db = env.ORDERS_DB;
  const url = new URL(request.url);

  // -------- GET --------
  if (request.method === 'GET') {
    const id = url.searchParams.get('id');
    if (id) return tallerDetail(db, env, url, id);

    const talleres = await listTalleres(db);
    const out = [];
    for (const t of talleres) {
      const m = await db.prepare('SELECT COUNT(*) AS n FROM membresias WHERE taller_id = ? AND activo = 1').bind(t.id).first();
      const k = await db.prepare("SELECT COALESCE(SUM(CASE WHEN estado='paid' THEN monto ELSE 0 END),0) pagado, COALESCE(SUM(CASE WHEN estado IN ('pending','overdue') THEN monto ELSE 0 END),0) pendiente FROM cobros WHERE taller_id = ?").bind(t.id).first();
      out.push({ ...t, nApoderados: m?.n || 0, meses: periodRange(t.mes_inicio, t.mes_fin).length, pagado: k?.pagado || 0, pendiente: k?.pendiente || 0 });
    }
    return json({ ok: true, talleres: out });
  }

  if (request.method !== 'POST') return json({ error: 'Método no permitido.' }, 405);

  let body;
  try { body = await request.json(); } catch { return json({ error: 'JSON inválido.' }, 400); }
  const op = String(body?.op || 'save');
  const now = new Date().toISOString();

  if (op === 'delete') {
    const id = String(body?.id || '');
    if (!id) return json({ error: 'Falta id.' }, 400);
    await db.batch([
      db.prepare('DELETE FROM membresia_alumnos WHERE membresia_id IN (SELECT id FROM membresias WHERE taller_id = ?)').bind(id),
      db.prepare('DELETE FROM membresias WHERE taller_id = ?').bind(id),
      db.prepare('DELETE FROM cobros WHERE taller_id = ?').bind(id),
      db.prepare('DELETE FROM talleres WHERE id = ?').bind(id),
    ]);
    return json({ ok: true });
  }

  const nombre = String(body?.nombre || '').trim();
  const mesI = String(body?.mes_inicio || '').trim();
  const mesF = String(body?.mes_fin || '').trim();
  if (!nombre) return json({ error: 'Falta el nombre del taller.' }, 400);
  if (!validRange(mesI, mesF)) return json({ error: 'Rango de meses inválido (usa YYYY-MM, inicio ≤ fin).' }, 400);

  if (op === 'duplicate') {
    const src = await getTaller(db, String(body?.id || ''));
    if (!src) return json({ error: 'Taller origen no encontrado.' }, 404);
    const monto = Math.round(Number(body?.monto ?? src.monto));
    if (!(monto >= 350)) return json({ error: 'El monto debe ser ≥ 350.' }, 400);
    const newId = await freshId(db, nombre);
    const diaV = clampDia(body?.dia_vencimiento ?? src.dia_vencimiento);
    await db.prepare('INSERT INTO talleres (id, nombre, mes_inicio, mes_fin, monto, dia_vencimiento, acepta_beca, wa_grupo, wa_numero, mensajes, activo, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?)')
      .bind(newId, nombre, mesI, mesF, monto, diaV, src.acepta_beca ? 1 : 0, src.wa_grupo || null, src.wa_numero || null, src.mensajes || null, now).run();

    // Copiar membresías (apoderado + hijos + descuento). La beca NO se copia (sus meses no aplican al nuevo rango).
    const mems = (await db.prepare('SELECT * FROM membresias WHERE taller_id = ? AND activo = 1').bind(src.id).all()).results || [];
    for (const m of mems) {
      const kids = (await db.prepare('SELECT alumno_id FROM membresia_alumnos WHERE membresia_id = ?').bind(m.id).all()).results || [];
      await setMembership(db, { tallerId: newId, apoderadoId: m.apoderado_id, descuento_pct: m.descuento_pct, beca_pct: 0, alumnoIds: kids.map((k) => k.alumno_id) });
    }
    const nt = await getTaller(db, newId);
    await syncTaller(db, nt);
    return json({ ok: true, id: newId, apoderados: mems.length });
  }

  // save (crear / actualizar)
  const monto = Math.round(Number(body?.monto));
  if (!(monto >= 350)) return json({ error: 'El monto (mensualidad) debe ser ≥ 350.' }, 400);
  const diaV = clampDia(body?.dia_vencimiento);
  const acepta = body?.acepta_beca ? 1 : 0;
  const id = String(body?.id || '').trim() || (await freshId(db, nombre));
  const activo = body?.activo === false ? 0 : 1;
  const waGrupo = body?.wa_grupo ? String(body.wa_grupo).trim() : null;
  const waNumero = body?.wa_numero ? String(body.wa_numero).trim() : null;
  const mensajes = body?.mensajes ? JSON.stringify(parseMensajes(body.mensajes)) : null;
  // Campos de taller "evento" (pago único). Un evento es un taller con mes_inicio==mes_fin.
  const tipo = body?.tipo === 'evento' ? 'evento' : 'mensual';
  const fechaDesc = body?.fecha_desc ? String(body.fecha_desc).trim() : null;
  const lugar = body?.lugar ? String(body.lugar).trim() : null;
  const descripcion = body?.descripcion ? String(body.descripcion).trim() : null;
  const posInt = (v) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n > 0 ? n : null; };
  const cupoMin = posInt(body?.cupo_min);
  const cupoMax = posInt(body?.cupo_max);
  const inscAbierta = body?.inscripcion_abierta === false ? 0 : 1;
  // Fechas/horas estructuradas (solo evento): capturadas con selectores de calendario.
  const ymd = (v) => { const s = String(v || '').trim(); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null; };
  const hm = (v) => { const s = String(v || '').trim(); return /^\d{2}:\d{2}$/.test(s) ? s : null; };
  const fechaIni = ymd(body?.fecha_inicio);
  const fechaFin = ymd(body?.fecha_fin);
  const horaIni = hm(body?.hora_inicio);
  const horaFin = hm(body?.hora_fin);
  const fechaLim = ymd(body?.fecha_limite);
  await db.prepare(
    `INSERT INTO talleres (id, nombre, mes_inicio, mes_fin, monto, dia_vencimiento, acepta_beca, wa_grupo, wa_numero, mensajes, activo, tipo, fecha_desc, lugar, descripcion, cupo_min, cupo_max, inscripcion_abierta, fecha_inicio, fecha_fin, hora_inicio, hora_fin, fecha_limite, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET nombre=excluded.nombre, mes_inicio=excluded.mes_inicio,
       mes_fin=excluded.mes_fin, monto=excluded.monto, dia_vencimiento=excluded.dia_vencimiento,
       acepta_beca=excluded.acepta_beca, wa_grupo=excluded.wa_grupo, wa_numero=excluded.wa_numero,
       mensajes=COALESCE(excluded.mensajes, talleres.mensajes), activo=excluded.activo,
       tipo=excluded.tipo, fecha_desc=excluded.fecha_desc, lugar=excluded.lugar,
       descripcion=excluded.descripcion, cupo_min=excluded.cupo_min, cupo_max=excluded.cupo_max,
       inscripcion_abierta=excluded.inscripcion_abierta, fecha_inicio=excluded.fecha_inicio,
       fecha_fin=excluded.fecha_fin, hora_inicio=excluded.hora_inicio, hora_fin=excluded.hora_fin,
       fecha_limite=excluded.fecha_limite`
  ).bind(id, nombre, mesI, mesF, monto, diaV, acepta, waGrupo, waNumero, mensajes, activo, tipo, fechaDesc, lugar, descripcion, cupoMin, cupoMax, inscAbierta, fechaIni, fechaFin, horaIni, horaFin, fechaLim, now).run();

  // Auto-generar/actualizar cobros con el rango y monto nuevos (lo pagado queda intacto).
  const t = await getTaller(db, id);
  await syncTaller(db, t);
  return json({ ok: true, id });
}

/* ---------- Página de un taller ---------- */
async function tallerDetail(db, env, url, id) {
  const taller = await getTaller(db, id);
  if (!taller) return json({ error: 'Taller no encontrado.' }, 404);
  const dia = taller.dia_vencimiento;
  const origin = url.origin;

  const kpi = await db.prepare(
    "SELECT COALESCE(SUM(CASE WHEN estado='paid' THEN monto ELSE 0 END),0) pagado, COALESCE(SUM(CASE WHEN estado IN ('pending','overdue') THEN monto ELSE 0 END),0) pendiente FROM cobros WHERE taller_id = ?"
  ).bind(id).first();
  const nAp = await db.prepare('SELECT COUNT(*) n FROM membresias WHERE taller_id = ? AND activo = 1').bind(id).first();
  const nNi = await db.prepare(
    'SELECT COUNT(*) n FROM membresia_alumnos ma JOIN membresias m ON m.id = ma.membresia_id JOIN alumnos al ON al.id = ma.alumno_id AND al.activo = 1 WHERE m.taller_id = ? AND m.activo = 1'
  ).bind(id).first();
  const ym = currentPeriodo();
  const mesKpi = await db.prepare("SELECT COALESCE(SUM(monto),0) recaudado FROM cobros WHERE taller_id = ? AND estado='paid' AND substr(paid_at,1,7)=?").bind(id, ym).first();
  const mesPendKpi = await db.prepare("SELECT COALESCE(SUM(monto),0) pendiente FROM cobros WHERE taller_id = ? AND estado IN ('pending','overdue') AND periodo=?").bind(id, ym).first();

  // Avance del taller: en qué mes del rango vamos (Mes X de N).
  const rango = periodRange(taller.mes_inicio, taller.mes_fin);
  const N = rango.length;
  let avance = { mes: 0, n: N, label: 'Por comenzar' };
  const idx = rango.indexOf(ym);
  if (idx >= 0) avance = { mes: idx + 1, n: N, label: `Mes ${idx + 1} de ${N}` };
  else if (ym > taller.mes_fin) avance = { mes: N, n: N, label: 'Finalizado' };
  else avance = { mes: 0, n: N, label: `Por comenzar (${periodLabel(taller.mes_inicio)})` };

  const porPeriodo = (await db.prepare(
    `SELECT periodo, COUNT(*) n, SUM(CASE WHEN estado='paid' THEN 1 ELSE 0 END) pagados,
       COALESCE(SUM(CASE WHEN estado IN ('pending','overdue') THEN monto ELSE 0 END),0) pendiente
     FROM cobros WHERE taller_id = ? GROUP BY periodo ORDER BY periodo ASC`
  ).bind(id).all()).results || [];
  const periodos = porPeriodo.map((p) => ({ periodo: p.periodo, periodoLabel: periodLabel(p.periodo), pagados: p.pagados, n: p.n, pendiente: p.pendiente }));

  // Mes por defecto: el actual si existe, si no el primer mes con pendientes, si no el primero.
  const pendientePer = periodos.find((p) => p.pendiente > 0);
  const defaultPer = periodos.find((p) => p.periodo === ym) ? ym : (pendientePer ? pendientePer.periodo : (periodos[0] ? periodos[0].periodo : ''));
  const periodo = url.searchParams.get('periodo') || defaultPer;
  const filtro = url.searchParams.get('filtro') || 'all';

  // Mensajes/plantillas del taller. La secuencia se normaliza a los 4 recordatorios
  // de grupo (así una secuencia vieja guardada no descoloca el riel ni el modal).
  const msgs = parseMensajes(taller.mensajes);
  msgs.secuencia = normalizaSecuencia(msgs.secuencia);
  const portalBase = origin + '/animakids/pagos';
  const mesLabelPer = periodo ? periodLabel(periodo) : '';
  const fechaVenc = periodo ? vencimientoISO(periodo, dia) : '';

  let rows = [];
  if (periodo) {
    let where = 'c.taller_id = ? AND c.periodo = ?';
    if (filtro === 'pending') where += " AND c.estado IN ('pending','overdue')";
    else if (filtro === 'paid') where += " AND c.estado = 'paid'";
    const res = (await db.prepare(
      `SELECT c.id, c.apoderado_id, c.periodo, c.n_alumnos, c.alumnos, c.monto, c.monto_base, c.descuento_pct, c.beca_pct, c.estado, c.paid_at,
              a.nombre apoderado, a.email, a.telefono, a.rut
       FROM cobros c JOIN apoderados a ON a.id = c.apoderado_id
       WHERE ${where} ORDER BY (c.estado='paid'), a.nombre`
    ).bind(id, periodo).all()).results || [];
    rows = await Promise.all(res.map(async (r) => {
      const alerta = pagoAlerta(r.periodo, dia, r.estado);
      // DM personal SOLO para atrasados (fuera de plazo): link del portal con RUT precargado.
      let waPersonal = null;
      if (alerta.nivel === 3 && r.estado !== 'paid') {
        const link = r.rut ? portalBase + '?rut=' + encodeURIComponent(formatRut(r.rut)) : portalBase;
        const texto = renderPlantilla(msgs.personal, { nombre: r.apoderado, mes: mesLabelPer, taller: taller.nombre, fecha: fechaVenc, link });
        const fono = waPhone(r.telefono);
        waPersonal = { texto, href: fono ? 'https://wa.me/' + fono + '?text=' + encodeURIComponent(texto) : null };
      }
      return {
        ...r,
        alerta,
        payLink: env.PAGOS_LINK_SECRET ? origin + '/animakids/pagos?c=' + encodeURIComponent(await signLink(env.PAGOS_LINK_SECRET, r.id)) : null,
        waPersonal,
      };
    }));
  }

  // Cobranza del mes seleccionado + trazabilidad de envíos.
  let cobranza = { pagados: 0, total: 0, pct: 0, pendientes: 0, completo: false };
  let envios = [];
  let grupoMensaje = '';
  if (periodo) {
    const cp = periodos.find((p) => p.periodo === periodo);
    const total = cp ? cp.n : 0;
    const pagados = cp ? cp.pagados : 0;
    cobranza = {
      pagados, total, pendientes: total - pagados,
      pct: total ? Math.round((pagados / total) * 100) : 0,
      completo: total > 0 && pagados >= total,
    };
    grupoMensaje = renderPlantilla(msgs.grupo, { taller: taller.nombre, mes: mesLabelPer, fecha: fechaVenc, link: portalBase });
    const ev = (await db.prepare('SELECT id, enviado_at, tipo, mensaje, n_pagados, n_total FROM envios WHERE taller_id = ? AND periodo = ? ORDER BY enviado_at ASC').bind(id, periodo).all()).results || [];
    envios = ev.map((e) => ({ ...e, fecha: fechaFromId(e.id), pct: e.n_total ? Math.round((e.n_pagados / e.n_total) * 100) : 0 }));
  }

  // ---- Histórico por mes (comportamiento de cobranza) + línea de tiempo del mes ----
  // Elegibles = cobros que SÍ deben pagar (excluye pausados/exentos). El % se calcula sobre elegibles.
  const allCobros = (await db.prepare(
    "SELECT periodo, estado, paid_at FROM cobros WHERE taller_id = ?"
  ).bind(id).all()).results || [];
  const enviosPorPer = (await db.prepare(
    'SELECT periodo, COUNT(*) n, MIN(enviado_at) primero FROM envios WHERE taller_id = ? GROUP BY periodo'
  ).bind(id).all()).results || [];
  const envMap = {}; for (const e of enviosPorPer) envMap[e.periodo] = { n: e.n, primero: e.primero };
  const perAgg = {}; // periodo -> { total, elegibles, pagados, pagos:[paid_at], ultimoPago }
  for (const c of allCobros) {
    const a = perAgg[c.periodo] || (perAgg[c.periodo] = { total: 0, elegibles: 0, pagados: 0, pagos: [], ultimoPago: null });
    a.total++;
    if (c.estado !== 'paused' && c.estado !== 'exento') a.elegibles++;
    if (c.estado === 'paid') {
      a.pagados++;
      if (c.paid_at) { a.pagos.push(c.paid_at); if (!a.ultimoPago || c.paid_at > a.ultimoPago) a.ultimoPago = c.paid_at; }
    }
  }
  const historial = periodos.map((p) => {
    const a = perAgg[p.periodo] || { total: 0, elegibles: 0, pagados: 0, pagos: [], ultimoPago: null };
    const venc = vencimientoISO(p.periodo, dia);
    const completo = a.elegibles > 0 && a.pagados >= a.elegibles;
    const em = envMap[p.periodo] || { n: 0, primero: null };
    return {
      periodo: p.periodo, periodoLabel: p.periodoLabel,
      total: a.total, elegibles: a.elegibles, pagados: a.pagados,
      pct: a.elegibles ? Math.round((a.pagados / a.elegibles) * 100) : 0,
      nEnvios: em.n, completo,
      diasCompletar: completo && a.ultimoPago ? diffDias(a.ultimoPago.slice(0, 10), venc) : null,
    };
  });

  // Línea de tiempo del mes seleccionado.
  let timeline = null;
  if (periodo) {
    const a = perAgg[periodo] || { total: 0, elegibles: 0, pagados: 0, pagos: [], ultimoPago: null };
    const completo = a.elegibles > 0 && a.pagados >= a.elegibles;
    const hoyYMD = new Date().toISOString().slice(0, 10);
    const diasVenc = diffDias(fechaVenc, hoyYMD);
    const cuenta = cuentaPhrase(diasVenc);
    const fechaDMY = toDMY(fechaVenc);
    // Envíos registrados por DÍA (id :<fecha>) → se puede enviar cualquier día del rango.
    const byDate = {}; for (const e of envios) if (e.fecha) byDate[e.fecha] = e;
    const schedule = reminderSchedule(periodo, dia).map((s, i) => {
      const mensaje = renderPlantilla((msgs.secuencia[i] || {}).texto || '', { taller: taller.nombre, mes: mesLabelPer, fecha: fechaDMY, link: portalBase, cuenta, dias: diasVenc });
      const ev = byDate[s.fecha] || null;
      let estado;
      if (ev) estado = 'enviado';
      else if (completo) estado = 'completo';
      else if (hoyYMD > s.fecha) estado = 'omitido';     // pasó su día recomendado sin enviar
      else if (hoyYMD === s.fecha) estado = 'hoy';
      else estado = 'futuro';
      return {
        ...s, i, estado, mensaje,
        enviado: !!ev,
        enviadoAt: ev ? ev.enviado_at : null,
        actualMensaje: ev ? (ev.mensaje || null) : null,
      };
    });
    // Todos los envíos del mes (cualquier día), para pintar marcas en el riel.
    const sends = envios.filter((e) => e.fecha).map((e) => ({ fecha: e.fecha, enviadoAt: e.enviado_at, mensaje: e.mensaje || null }));
    // Pendientes del mes con link directo (para envío 1:1 tras el plazo).
    const pres = (await db.prepare(
      `SELECT c.id, c.apoderado_id, c.monto, c.estado, a.nombre apoderado, a.email, a.telefono, a.rut
       FROM cobros c JOIN apoderados a ON a.id = c.apoderado_id
       WHERE c.taller_id = ? AND c.periodo = ? AND c.estado IN ('pending','overdue')
       ORDER BY a.nombre`
    ).bind(id, periodo).all()).results || [];
    const pendientes = await Promise.all(pres.map(async (r) => {
      const link = r.rut ? portalBase + '?rut=' + encodeURIComponent(formatRut(r.rut)) : portalBase;
      const texto = renderPlantilla(msgs.personal, { nombre: r.apoderado, mes: mesLabelPer, taller: taller.nombre, fecha: fechaVenc, link });
      const fono = waPhone(r.telefono);
      return {
        apoderado_id: r.apoderado_id, apoderado: r.apoderado, email: r.email, monto: r.monto,
        alerta: pagoAlerta(periodo, dia, r.estado),
        payLink: env.PAGOS_LINK_SECRET ? origin + '/animakids/pagos?c=' + encodeURIComponent(await signLink(env.PAGOS_LINK_SECRET, r.id)) : null,
        waTexto: texto,
        waHref: fono ? 'https://wa.me/' + fono + '?text=' + encodeURIComponent(texto) : null,
      };
    }));
    timeline = {
      venc: fechaVenc, dia, now: new Date().toISOString(),
      total: a.total, elegibles: a.elegibles, pagados: a.pagados,
      pct: a.elegibles ? Math.round((a.pagados / a.elegibles) * 100) : 0,
      completo,
      completadoAt: completo ? a.ultimoPago : null,
      diasCompletar: completo && a.ultimoPago ? diffDias(a.ultimoPago.slice(0, 10), fechaVenc) : null,
      pagos: a.pagos.slice().sort(),
      schedule, pendientes, sends,
    };
  }

  // Roster de apoderados del taller (membresías).
  const mem = (await db.prepare(
    `SELECT m.apoderado_id, a.nombre, a.email, a.telefono, a.rut,
       m.descuento_pct, m.beca_pct, m.beca_desde, m.beca_hasta,
       (SELECT COUNT(*) FROM membresia_alumnos ma JOIN alumnos al ON al.id=ma.alumno_id AND al.activo=1 WHERE ma.membresia_id=m.id) n_alumnos,
       (SELECT GROUP_CONCAT(al.nombre, ', ') FROM membresia_alumnos ma JOIN alumnos al ON al.id=ma.alumno_id AND al.activo=1 WHERE ma.membresia_id=m.id) alumnos,
       COALESCE((SELECT SUM(monto) FROM cobros c WHERE c.taller_id=m.taller_id AND c.apoderado_id=m.apoderado_id AND c.estado='paid'),0) pagado,
       COALESCE((SELECT SUM(monto) FROM cobros c WHERE c.taller_id=m.taller_id AND c.apoderado_id=m.apoderado_id AND c.estado IN ('pending','overdue')),0) pendiente,
       (SELECT MIN(periodo) FROM cobros c WHERE c.taller_id=m.taller_id AND c.apoderado_id=m.apoderado_id AND c.estado IN ('pending','overdue')) proximo
     FROM membresias m JOIN apoderados a ON a.id = m.apoderado_id
     WHERE m.taller_id = ? AND m.activo = 1 ORDER BY a.nombre`
  ).bind(id).all()).results || [];
  const apoderados = mem.map((r) => ({
    apoderado_id: r.apoderado_id, nombre: r.nombre, email: r.email, telefono: r.telefono,
    rut: r.rut, rutFmt: r.rut ? formatRut(r.rut) : null,
    n_alumnos: r.n_alumnos, alumnos: r.alumnos,
    descuento_pct: r.descuento_pct, beca_pct: r.beca_pct, beca_desde: r.beca_desde, beca_hasta: r.beca_hasta,
    pagado: r.pagado, pendiente: r.pendiente,
    alerta: r.proximo ? pagoAlerta(r.proximo, dia, 'pending') : { nivel: 0, label: '' },
  }));

  return json({
    ok: true,
    taller: { ...taller, mensajes: msgs },
    kpis: {
      pagado: kpi?.pagado || 0, pendiente: kpi?.pendiente || 0,
      nApoderados: nAp?.n || 0, nNinos: nNi?.n || 0,
      recaudadoMes: mesKpi?.recaudado || 0, pendienteMes: mesPendKpi?.pendiente || 0, mesLabel: periodLabel(ym), avance,
    },
    periodos, periodo, filtro, rows, apoderados,
    cobranza, envios, grupoMensaje, historial, timeline,
    waGrupo: taller.wa_grupo || null, waNumero: taller.wa_numero || null,
  });
}
