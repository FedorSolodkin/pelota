-- Apply only after backup and validation in an isolated D1 database.
CREATE TABLE IF NOT EXISTS deal_decisions (
 id TEXT PRIMARY KEY, client_id TEXT NOT NULL REFERENCES clients(id), actor TEXT NOT NULL,
 action TEXT NOT NULL, contact_id TEXT NOT NULL, client_version INTEGER NOT NULL,
 preview TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('pending','sending','done','uncertain','expired')),
 created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS deal_decisions_active ON deal_decisions(contact_id)
 WHERE status IN ('pending','sending','uncertain');
CREATE UNIQUE INDEX IF NOT EXISTS deal_decisions_completed ON deal_decisions(contact_id,action)
 WHERE status='done';
