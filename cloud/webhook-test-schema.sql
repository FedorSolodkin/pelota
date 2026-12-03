CREATE TABLE IF NOT EXISTS webhook_test_observations (
 digest TEXT PRIMARY KEY,
 received_at INTEGER NOT NULL,
 kind TEXT NOT NULL
);
