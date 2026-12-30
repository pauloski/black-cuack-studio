-- migrate-pagos-v4.sql — Talleres tipo "evento" (pago único) + inscripción pública.
--
-- Un taller "evento" es un taller donde mes_inicio == mes_fin: syncTaller genera UNA
-- sola cuota por apoderado. tipo solo distingue el flujo (fechas en vez de meses,
-- inscripción pública con reserva, cupos) y las etiquetas de UI.
--
-- NO es idempotente (ALTER ... ADD COLUMN falla si la columna existe). Ejecutar una vez.

ALTER TABLE talleres ADD COLUMN tipo TEXT NOT NULL DEFAULT 'mensual';   -- mensual | evento
ALTER TABLE talleres ADD COLUMN fecha_desc TEXT;                         -- texto libre de fechas, ej. "Sáb 17 y Dom 18 de enero · 10:00–12:00"
ALTER TABLE talleres ADD COLUMN lugar TEXT;                              -- dónde se hace (opcional)
ALTER TABLE talleres ADD COLUMN descripcion TEXT;                        -- pitch / qué incluye (para la landing)
ALTER TABLE talleres ADD COLUMN cupo_min INTEGER;                        -- mínimo de niños para que el taller se realice
ALTER TABLE talleres ADD COLUMN cupo_max INTEGER;                        -- máximo de niños (cierra inscripción al llenarse)
ALTER TABLE talleres ADD COLUMN inscripcion_abierta INTEGER NOT NULL DEFAULT 1;  -- 1 = acepta inscripciones públicas
