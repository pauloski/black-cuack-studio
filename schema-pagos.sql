-- ============================================================================
-- schema-pagos.sql — Cobros mensuales de talleres (D1: blackquack-stock)
--
-- Modelo:
--   apoderados (GLOBAL) ──< alumnos (sus hijos)
--        │
--        └──< membresias >── talleres        (muchos-a-muchos)
--                 │
--                 └──< membresia_alumnos      (qué hijos asisten a ESE taller)
--
--   cobros: una cuota por (apoderado, taller, mes). monto = base × ajustes
--   (descuento % + beca). Lo pagado queda congelado.
--
-- Aplicar en PREVIEW:
--   npx wrangler d1 execute blackquack-stock-preview --remote --file=schema-pagos.sql
-- En PRODUCCIÓN (cuando se valide), misma orden con blackquack-stock.
-- Para migrar datos existentes al nuevo modelo: migrate-pagos-v2.sql
-- ============================================================================

-- --- Talleres ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS talleres (
  id         TEXT PRIMARY KEY,            -- slug, ej. 'taller-2027'
  nombre     TEXT NOT NULL,
  mes_inicio TEXT NOT NULL,               -- 'YYYY-MM'
  mes_fin    TEXT NOT NULL,               -- 'YYYY-MM'
  monto      INTEGER NOT NULL CHECK (monto >= 0),  -- mensualidad por alumno (CLP)
  dia_vencimiento INTEGER NOT NULL DEFAULT 5,      -- día del mes en que vence cada cuota
  acepta_beca INTEGER NOT NULL DEFAULT 0,          -- 1 = permite asignar becas a apoderados
  wa_grupo   TEXT,                                 -- link de invitación del grupo (chat.whatsapp.com/...)
  wa_numero  TEXT,                                 -- número alternativo para difusión (opcional)
  mensajes   TEXT,                                 -- JSON { grupo, personal, secuencia:[{momento,texto}] }
  activo     INTEGER NOT NULL DEFAULT 1,
  created_at TEXT
);

-- --- Apoderados (GLOBALES) --------------------------------------------------
CREATE TABLE IF NOT EXISTS apoderados (
  id         TEXT PRIMARY KEY,            -- 'ap_<slug(email)>'
  nombre     TEXT NOT NULL,
  email      TEXT NOT NULL,
  telefono   TEXT,
  rut        TEXT,
  activo     INTEGER NOT NULL DEFAULT 1,
  created_at TEXT,
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_apoderados_rut ON apoderados(rut);

-- --- Alumnos (hijos del apoderado) -----------------------------------------
CREATE TABLE IF NOT EXISTS alumnos (
  id          TEXT PRIMARY KEY,           -- 'ap_<slug>:<slug(nombre)>'
  apoderado_id TEXT NOT NULL,
  nombre      TEXT NOT NULL,
  curso       TEXT,
  activo      INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT
);
CREATE INDEX IF NOT EXISTS idx_alumnos_apoderado ON alumnos(apoderado_id);

-- --- Membresías (apoderado ⇄ taller) ---------------------------------------
CREATE TABLE IF NOT EXISTS membresias (
  id            TEXT PRIMARY KEY,         -- '<taller_id>:<apoderado_id>'
  taller_id     TEXT NOT NULL,
  apoderado_id  TEXT NOT NULL,
  descuento_pct INTEGER NOT NULL DEFAULT 0,   -- % off, todos los meses
  beca_pct      INTEGER NOT NULL DEFAULT 0,   -- % cubierto por beca (100 = total)
  beca_desde    TEXT,                         -- 'YYYY-MM' (NULL = sin beca)
  beca_hasta    TEXT,
  activo        INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT,
  UNIQUE (taller_id, apoderado_id)
);
CREATE INDEX IF NOT EXISTS idx_membresias_taller ON membresias(taller_id);
CREATE INDEX IF NOT EXISTS idx_membresias_apoderado ON membresias(apoderado_id);

-- --- Qué hijos del apoderado asisten a ESE taller --------------------------
CREATE TABLE IF NOT EXISTS membresia_alumnos (
  membresia_id TEXT NOT NULL,
  alumno_id    TEXT NOT NULL,
  PRIMARY KEY (membresia_id, alumno_id)
);

-- --- Cobros (cuota por apoderado, taller y mes) ----------------------------
CREATE TABLE IF NOT EXISTS cobros (
  id            TEXT PRIMARY KEY,          -- '<taller_id>:<apoderado_id>:<periodo>'
  apoderado_id  TEXT NOT NULL,
  taller_id     TEXT NOT NULL,
  periodo       TEXT NOT NULL,             -- 'YYYY-MM'
  n_alumnos     INTEGER NOT NULL DEFAULT 1,
  alumnos       TEXT,                      -- nombres congelados al generar
  monto_base    INTEGER NOT NULL DEFAULT 0,   -- mensualidad × nº hijos (sin ajustes)
  descuento_pct INTEGER NOT NULL DEFAULT 0,
  beca_pct      INTEGER NOT NULL DEFAULT 0,
  monto         INTEGER NOT NULL DEFAULT 0,    -- a pagar (tras descuento + beca)
  estado        TEXT NOT NULL DEFAULT 'pending',  -- pending|paid|overdue|paused|exento
  flow_token    TEXT,
  flow_order    TEXT,
  pay_url       TEXT,
  created_at    TEXT,
  paid_at       TEXT,
  reminder_sent_at TEXT,
  UNIQUE (apoderado_id, taller_id, periodo)
);
CREATE INDEX IF NOT EXISTS idx_cobros_periodo    ON cobros(periodo);
CREATE INDEX IF NOT EXISTS idx_cobros_estado     ON cobros(estado);
CREATE INDEX IF NOT EXISTS idx_cobros_flow_token ON cobros(flow_token);
CREATE INDEX IF NOT EXISTS idx_cobros_taller     ON cobros(taller_id);

-- --- Envíos de cobranza (trazabilidad de recordatorios por taller+periodo) ---
CREATE TABLE IF NOT EXISTS envios (
  id          TEXT PRIMARY KEY,              -- '<taller_id>:<periodo>:<timestamp>'
  taller_id   TEXT NOT NULL,
  periodo     TEXT NOT NULL,                 -- 'YYYY-MM' que se está cobrando
  tipo        TEXT NOT NULL DEFAULT 'grupo', -- grupo|personal
  mensaje     TEXT,                          -- texto enviado (snapshot)
  n_pagados   INTEGER NOT NULL DEFAULT 0,    -- pagados al momento del disparo
  n_total     INTEGER NOT NULL DEFAULT 0,    -- total de cobros del periodo al disparar
  enviado_at  TEXT                           -- ISO
);
CREATE INDEX IF NOT EXISTS idx_envios_taller_periodo ON envios(taller_id, periodo);
