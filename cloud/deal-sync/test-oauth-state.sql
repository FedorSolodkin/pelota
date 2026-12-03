CREATE TABLE IF NOT EXISTS test_oauth_states (
  state_hash TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS test_oauth_states_expiry ON test_oauth_states(expires_at);
