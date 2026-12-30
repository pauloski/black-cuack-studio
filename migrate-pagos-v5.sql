-- migrate-pagos-v5.sql — Fechas estructuradas para talleres tipo "evento".
--
-- El admin captura fechas/horas con selectores de calendario; fecha_desc se genera
-- solo para mostrar. mes_inicio/mes_fin siguen = al mes de inicio (una sola cuota).
--
-- NO es idempotente (ALTER ... ADD COLUMN falla si la columna existe). Ejecutar una vez.

ALTER TABLE talleres ADD COLUMN fecha_inicio TEXT;   -- 'YYYY-MM-DD' primer día del taller
ALTER TABLE talleres ADD COLUMN fecha_fin TEXT;      -- 'YYYY-MM-DD' último día (NULL = mismo día)
ALTER TABLE talleres ADD COLUMN hora_inicio TEXT;    -- 'HH:MM'
ALTER TABLE talleres ADD COLUMN hora_fin TEXT;       -- 'HH:MM'
ALTER TABLE talleres ADD COLUMN fecha_limite TEXT;   -- 'YYYY-MM-DD' cierre de inscripciones (último día para reservar)
