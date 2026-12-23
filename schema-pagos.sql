-- BlackQuack — Cobros mensuales (Taller Animakids) sobre Cloudflare D1.
-- Vive en la MISMA base que el stock (`blackquack-stock` / binding ORDERS_DB).
-- Aplicar una vez por ambiente:
--   npx wrangler d1 execute blackquack-stock --remote  --file=schema-pagos.sql   (producción)
--   npx wrangler d1 execute blackquack-stock-preview --remote --file=schema-pagos.sql (preview)
--   npx wrangler d1 execute blackquack-stock --local --file=schema-pagos.sql       (local)
--
-- Modelo: el APODERADO paga; cada ALUMNO es un cupo del taller (un apoderado puede
-- tener varios hijos → varios alumnos). El COBRO es CONSOLIDADO por apoderado y mes:
-- un solo link de pago, monto = mensualidad × nº de hijos activos (congelado al generar).

-- Quién paga.
CREATE TABLE IF NOT EXISTS apoderados (
  id         TEXT PRIMARY KEY,            -- estable, derivado del email (ver _lib/pagos.js)
  nombre     TEXT NOT NULL,
  email      TEXT NOT NULL,
  telefono   TEXT,                        -- formato 569XXXXXXXX (para wa.me)
  rut        TEXT,                        -- normalizado sin puntos ni guion (ej. 12345678K); para el portal por RUT
  activo     INTEGER NOT NULL DEFAULT 1,
  created_at TEXT,
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_apoderados_rut ON apoderados(rut);

-- Para bases ya creadas sin la columna rut (ignora el error si ya existe):
--   ALTER TABLE apoderados ADD COLUMN rut TEXT;

-- Qué se cobra: cada cupo de niño/a, ligado a su apoderado.
CREATE TABLE IF NOT EXISTS alumnos (
  id           TEXT PRIMARY KEY,          -- apoderado_id + ':' + slug(nombre)
  apoderado_id TEXT NOT NULL,
  nombre       TEXT NOT NULL,
  curso        TEXT,
  activo       INTEGER NOT NULL DEFAULT 1,
  created_at   TEXT
);
CREATE INDEX IF NOT EXISTS idx_alumnos_apoderado ON alumnos(apoderado_id);

-- El cobro mensual consolidado por apoderado. PK = apoderado:periodo → generar es
-- idempotente (no se duplica un mes) y el monto queda CONGELADO al crearse.
CREATE TABLE IF NOT EXISTS cobros (
  id              TEXT PRIMARY KEY,        -- '<apoderadoId>:<periodo>'  ej. ap_juan-gmail-com:2027-03
  apoderado_id    TEXT NOT NULL,
  periodo         TEXT NOT NULL,           -- 'YYYY-MM'
  n_alumnos       INTEGER NOT NULL DEFAULT 1,
  alumnos         TEXT,                    -- nombres congelados: "Sofía, Mateo" (para el recibo)
  monto           INTEGER NOT NULL CHECK (monto >= 0),   -- CLP, congelado al generar
  estado          TEXT NOT NULL DEFAULT 'pending',       -- pending | paid | overdue
  flow_token      TEXT,                    -- token del último intento de pago en Flow
  flow_order      INTEGER,
  pay_url         TEXT,                    -- url de Flow del último intento (url?token=)
  created_at      TEXT,
  paid_at         TEXT,
  reminder_sent_at TEXT,                   -- antimora: marca que ya se avisó (Fase 3)
  UNIQUE (apoderado_id, periodo)
);
CREATE INDEX IF NOT EXISTS idx_cobros_periodo   ON cobros(periodo);
CREATE INDEX IF NOT EXISTS idx_cobros_estado    ON cobros(estado);
CREATE INDEX IF NOT EXISTS idx_cobros_flowtoken ON cobros(flow_token);
