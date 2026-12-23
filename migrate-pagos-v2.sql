-- ============================================================================
-- migrate-pagos-v2.sql — Migra el modelo "apoderado por taller" al modelo
-- "apoderado global + membresías", SIN perder datos.
--
-- Clave: los ids actuales ya incrustan taller y email
--   apoderado:  '<taller>:ap_<slug(email)>'   → global: 'ap_<slug(email)>'
--   alumno:     '<taller>:ap_<slug>:<nombre>' → global: 'ap_<slug>:<nombre>'
-- El id global es la parte DESPUÉS del primer ':' (los slugs no contienen ':').
--
-- Lo pagado queda congelado (monto_base = monto). descuento/beca arrancan en 0.
-- Hacer backup antes (dump de talleres/apoderados/alumnos/cobros).
--
--   npx wrangler d1 execute blackquack-stock-preview --remote --file=migrate-pagos-v2.sql
-- ============================================================================

-- 1) Columnas nuevas en talleres (dia_vencimiento ya existe en Preview).
ALTER TABLE talleres ADD COLUMN acepta_beca INTEGER NOT NULL DEFAULT 0;

-- 2) Membresías: una por cada apoderado actual (conserva taller, estado, fecha).
CREATE TABLE IF NOT EXISTS membresias (
  id TEXT PRIMARY KEY, taller_id TEXT NOT NULL, apoderado_id TEXT NOT NULL,
  descuento_pct INTEGER NOT NULL DEFAULT 0, beca_pct INTEGER NOT NULL DEFAULT 0,
  beca_desde TEXT, beca_hasta TEXT, activo INTEGER NOT NULL DEFAULT 1, created_at TEXT,
  UNIQUE (taller_id, apoderado_id)
);
CREATE INDEX IF NOT EXISTS idx_membresias_taller ON membresias(taller_id);
CREATE INDEX IF NOT EXISTS idx_membresias_apoderado ON membresias(apoderado_id);
INSERT OR IGNORE INTO membresias (id, taller_id, apoderado_id, activo, created_at)
  SELECT id, taller_id, substr(id, instr(id, ':') + 1), activo, created_at FROM apoderados;

CREATE TABLE IF NOT EXISTS membresia_alumnos (
  membresia_id TEXT NOT NULL, alumno_id TEXT NOT NULL,
  PRIMARY KEY (membresia_id, alumno_id)
);
-- membresia_id = apoderado_id viejo (= id de membresía); alumno_id = id global del alumno.
INSERT OR IGNORE INTO membresia_alumnos (membresia_id, alumno_id)
  SELECT apoderado_id, substr(id, instr(id, ':') + 1) FROM alumnos;

-- 3) Reconstruir alumnos como globales.
CREATE TABLE alumnos_new (
  id TEXT PRIMARY KEY, apoderado_id TEXT NOT NULL, nombre TEXT NOT NULL,
  curso TEXT, activo INTEGER NOT NULL DEFAULT 1, created_at TEXT
);
INSERT OR IGNORE INTO alumnos_new (id, apoderado_id, nombre, curso, activo, created_at)
  SELECT substr(id, instr(id, ':') + 1),
         substr(apoderado_id, instr(apoderado_id, ':') + 1),
         nombre, curso, activo, created_at FROM alumnos;
DROP TABLE alumnos;
ALTER TABLE alumnos_new RENAME TO alumnos;
CREATE INDEX IF NOT EXISTS idx_alumnos_apoderado ON alumnos(apoderado_id);

-- 4) Reconstruir apoderados como globales (fusiona por email → 'ap_<slug>').
CREATE TABLE apoderados_new (
  id TEXT PRIMARY KEY, nombre TEXT NOT NULL, email TEXT NOT NULL,
  telefono TEXT, rut TEXT, activo INTEGER NOT NULL DEFAULT 1,
  created_at TEXT, updated_at TEXT
);
INSERT OR IGNORE INTO apoderados_new (id, nombre, email, telefono, rut, activo, created_at, updated_at)
  SELECT substr(id, instr(id, ':') + 1), nombre, email, telefono, rut, activo, created_at, updated_at
  FROM apoderados;
DROP TABLE apoderados;
ALTER TABLE apoderados_new RENAME TO apoderados;
CREATE INDEX IF NOT EXISTS idx_apoderados_rut ON apoderados(rut);

-- 5) Reconstruir cobros: apoderado_id global, columnas nuevas, unique (ap, taller, periodo).
CREATE TABLE cobros_new (
  id TEXT PRIMARY KEY, apoderado_id TEXT NOT NULL, taller_id TEXT NOT NULL,
  periodo TEXT NOT NULL, n_alumnos INTEGER NOT NULL DEFAULT 1, alumnos TEXT,
  monto_base INTEGER NOT NULL DEFAULT 0, descuento_pct INTEGER NOT NULL DEFAULT 0,
  beca_pct INTEGER NOT NULL DEFAULT 0, monto INTEGER NOT NULL DEFAULT 0,
  estado TEXT NOT NULL DEFAULT 'pending', flow_token TEXT, flow_order TEXT, pay_url TEXT,
  created_at TEXT, paid_at TEXT, reminder_sent_at TEXT,
  UNIQUE (apoderado_id, taller_id, periodo)
);
INSERT OR IGNORE INTO cobros_new (id, apoderado_id, taller_id, periodo, n_alumnos, alumnos,
  monto_base, descuento_pct, beca_pct, monto, estado, flow_token, flow_order, pay_url,
  created_at, paid_at, reminder_sent_at)
  SELECT id, substr(apoderado_id, instr(apoderado_id, ':') + 1), taller_id, periodo,
    n_alumnos, alumnos, monto, 0, 0, monto, estado, flow_token, flow_order, pay_url,
    created_at, paid_at, reminder_sent_at FROM cobros;
DROP TABLE cobros;
ALTER TABLE cobros_new RENAME TO cobros;
CREATE INDEX IF NOT EXISTS idx_cobros_periodo    ON cobros(periodo);
CREATE INDEX IF NOT EXISTS idx_cobros_estado     ON cobros(estado);
CREATE INDEX IF NOT EXISTS idx_cobros_flow_token ON cobros(flow_token);
CREATE INDEX IF NOT EXISTS idx_cobros_taller     ON cobros(taller_id);
