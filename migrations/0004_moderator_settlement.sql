ALTER TABLE wagers ADD COLUMN decided_by_sub TEXT;

CREATE INDEX IF NOT EXISTS wagers_decided_by ON wagers(decided_by_sub);
