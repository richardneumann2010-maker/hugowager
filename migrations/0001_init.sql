CREATE TABLE IF NOT EXISTS wagers (
  id TEXT PRIMARY KEY,
  pot TEXT NOT NULL UNIQUE,
  kit TEXT NOT NULL,
  stake INTEGER NOT NULL CHECK (stake >= 1000),
  status TEXT NOT NULL,
  creator_sub TEXT NOT NULL,
  players_json TEXT NOT NULL,
  payment_ids_json TEXT NOT NULL,
  payment_states_json TEXT NOT NULL,
  vote0 INTEGER,
  vote1 INTEGER,
  winner_index INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS wagers_status_created ON wagers(status, created_at DESC);
CREATE INDEX IF NOT EXISTS wagers_creator ON wagers(creator_sub, created_at DESC);
