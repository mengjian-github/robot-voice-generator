-- The measurement table the platform's event record reads: `shipsite_e`
-- (name, path, props, created_at). 0001 created shipsite_events; QA's record
-- is built from shipsite_e, so the same row goes there too.
CREATE TABLE IF NOT EXISTS shipsite_e (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  path TEXT NOT NULL,
  props TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_shipsite_e_name ON shipsite_e (name);
CREATE INDEX IF NOT EXISTS idx_shipsite_e_created ON shipsite_e (created_at);
