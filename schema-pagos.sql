-- BlackQuack — Cobros mensuales (Taller Animakids) sobre Cloudflare D1.
-- Vive en la MISMA base que el stock (`blackquack-stock` / binding ORDERS_DB).
-- Aplicar una vez por ambiente:
--   npx wrangler d1 execute blackquack-stock --remote  --file=schema-pagos.sql   (producción)
--   npx wrangler d1 execute blackquack-stock-preview --remote --file=schema-pagos.sql (preview)
--   npx wrangler d1 execute blackquack-stock --local --file=schema-pagos.sql       (local)
--
-- Modelo:
--   TALLER   → una edición del taller (nombre, rango de meses, mensualidad).
--   APODERADO→ quien paga; pertenece a UN taller (duplicar taller = copiar lista).
--   ALUMNO   → cada cupo de niño/a, ligado a su apoderado.
--   COBRO    → consolidado por apoderado y mes: un link, monto = mensualidad × nº hijos
--              activos (congelado al generar). PK apoderado:periodo → generar es idempotente.

-- Una edición del taller.
CREATE TABLE IF NOT EXISTS talleres (
  id         TEXT PRIMARY KEY,            -- slug, ej. 'taller-2027'
  nombre     TEXT NOT NULL,
  mes_inicio TEXT NOT NULL,               -- 'YYYY-MM'
  mes_fin    TEXT NOT NULL,               -- 'YYYY-MM'
  monto      INTEGER NOT NULL CHECK (monto >= 0),  -- mensualidad por alumno (CLP)
  dia_vencimiento INTEGER NOT NULL DEFAULT 5,      -- día del mes en que vence cada cuota (para alertas)
  activo     INTEGER NOT NULL DEFAULT 1,
  created_at TEXT
);
-- Para bases ya creadas:  ALTER TABLE talleres ADD COLUMN dia_vencimiento INTEGER NOT NULL DEFAULT 5;

-- Quién paga (pertenece a un taller).
CREATE TABLE IF NOT EXISTS apoderados (
  id         TEXT PRIMARY KEY,            -- '<tallerId>:ap_<slug(email)>' (ver _lib/pagos.js)
  taller_id  TEXT NOT NULL,
  nombre     TEXT NOT NULL,
  email      TEXT NOT NULL,
  telefono   TEXT,                        -- 569XXXXXXXX (para wa.me)
  rut        TEXT,                        -- normalizado sin puntos ni guion (ej. 12345678K)
  activo     INTEGER NOT NULL DEFAULT 1,  -- 0 = pausado (no se le generan cobros nuevos)
  created_at TEXT,
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_apoderados_rut    ON apoderados(rut);
CREATE INDEX IF NOT EXISTS idx_apoderados_taller ON apoderados(taller_id);

-- Qué se cobra: cada cupo de niño/a.
CREATE TABLE IF NOT EXISTS alumnos (
  id           TEXT PRIMARY KEY,          -- apoderado_id + ':' + slug(nombre)
  apoderado_id TEXT NOT NULL,
  nombre       TEXT NOT NULL,
  curso        TEXT,
  activo       INTEGER NOT NULL DEFAULT 1,
  created_at   TEXT
);
CREATE INDEX IF NOT EXISTS idx_alumnos_apoderado ON alumnos(apoderado_id);

-- El cobro mensual consolidado. monto CONGELADO al generar.
CREATE TABLE IF NOT EXISTS cobros (
  id              TEXT PRIMARY KEY,        -- '<apoderadoId>:<periodo>'
  apoderado_id    TEXT NOT NULL,
  taller_id       TEXT NOT NULL,
  periodo         TEXT NOT NULL,           -- 'YYYY-MM'
  n_alumnos       INTEGER NOT NULL DEFAULT 1,
  alumnos         TEXT,                    -- nombres congelados: "Sofía, Mateo"
  monto           INTEGER NOT NULL CHECK (monto >= 0),
  estado          TEXT NOT NULL DEFAULT 'pending',   -- pending | paid | overdue
  flow_token      TEXT,
  flow_order      INTEGER,
  pay_url         TEXT,
  created_at      TEXT,
  paid_at         TEXT,
  reminder_sent_at TEXT,
  UNIQUE (apoderado_id, periodo)
);
CREATE INDEX IF NOT EXISTS idx_cobros_periodo   ON cobros(periodo);
CREATE INDEX IF NOT EXISTS idx_cobros_estado    ON cobros(estado);
CREATE INDEX IF NOT EXISTS idx_cobros_flowtoken ON cobros(flow_token);
CREATE INDEX IF NOT EXISTS idx_cobros_taller    ON cobros(taller_id);
