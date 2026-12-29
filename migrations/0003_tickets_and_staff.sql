CREATE TABLE IF NOT EXISTS tickets (
  id TEXT PRIMARY KEY,
  wager_id TEXT UNIQUE,
  subject TEXT NOT NULL,
  created_by_sub TEXT NOT NULL,
  created_by_name TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open', 'closed')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ticket_participants (
  ticket_id TEXT NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  user_sub TEXT NOT NULL,
  player_name TEXT NOT NULL,
  PRIMARY KEY (ticket_id, user_sub)
);

CREATE TABLE IF NOT EXISTS ticket_messages (
  id TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  sender_sub TEXT NOT NULL,
  sender_name TEXT NOT NULL,
  message TEXT NOT NULL CHECK (length(message) BETWEEN 1 AND 500),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ticket_reads (
  ticket_id TEXT NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  user_sub TEXT NOT NULL,
  read_at TEXT NOT NULL,
  PRIMARY KEY (ticket_id, user_sub)
);

CREATE TABLE IF NOT EXISTS staff_roles (
  player_name TEXT PRIMARY KEY COLLATE NOCASE,
  user_sub TEXT UNIQUE,
  granted_by_sub TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS tickets_updated ON tickets(updated_at DESC);
CREATE INDEX IF NOT EXISTS ticket_messages_time ON ticket_messages(ticket_id, created_at, id);
CREATE INDEX IF NOT EXISTS ticket_participants_user ON ticket_participants(user_sub, ticket_id);
