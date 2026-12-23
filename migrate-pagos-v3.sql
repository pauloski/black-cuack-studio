-- migrate-pagos-v3.sql — WhatsApp grupo + trazabilidad de envíos
-- Aplicar en PREVIEW:
--   npx wrangler d1 execute blackquack-stock-preview --remote --file=migrate-pagos-v3.sql
ALTER TABLE talleres ADD COLUMN wa_grupo TEXT;
ALTER TABLE talleres ADD COLUMN wa_numero TEXT;
ALTER TABLE talleres ADD COLUMN mensajes TEXT;

CREATE TABLE IF NOT EXISTS envios (
  id          TEXT PRIMARY KEY,
  taller_id   TEXT NOT NULL,
  periodo     TEXT NOT NULL,
  tipo        TEXT NOT NULL DEFAULT 'grupo',
  mensaje     TEXT,
  n_pagados   INTEGER NOT NULL DEFAULT 0,
  n_total     INTEGER NOT NULL DEFAULT 0,
  enviado_at  TEXT
);
CREATE INDEX IF NOT EXISTS idx_envios_taller_periodo ON envios(taller_id, periodo);
