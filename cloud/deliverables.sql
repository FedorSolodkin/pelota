CREATE TABLE IF NOT EXISTS client_deliverables (
 client_id TEXT NOT NULL REFERENCES clients(id), kind TEXT NOT NULL CHECK(kind IN ('demo','site')),
 url TEXT NOT NULL, updated_by TEXT NOT NULL, updated_at INTEGER NOT NULL, revision INTEGER NOT NULL DEFAULT 1,
 PRIMARY KEY(client_id,kind)
);
