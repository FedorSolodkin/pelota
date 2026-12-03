CREATE TABLE IF NOT EXISTS contact_creation_attempts (
 id TEXT PRIMARY KEY, client_id TEXT NOT NULL, email_key TEXT NOT NULL UNIQUE,
 actor TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('sending','done','uncertain')),
 contact_id TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
