CREATE TABLE IF NOT EXISTS wager_messages (
  id TEXT PRIMARY KEY,
  wager_id TEXT NOT NULL,
  sender_sub TEXT NOT NULL,
  sender_name TEXT NOT NULL,
  message TEXT NOT NULL CHECK (length(message) BETWEEN 1 AND 500),
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS wager_messages_chat_time
  ON wager_messages(wager_id, created_at, id);
