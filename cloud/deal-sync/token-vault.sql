-- Isolated sandbox only. A stuck refresh requires owner-authorized reconnect.
CREATE TABLE IF NOT EXISTS sandbox_oauth_vault (
 id INTEGER PRIMARY KEY CHECK(id=1),
 iv TEXT NOT NULL,
 ciphertext TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('ready','refreshing','reconnect_required')),
 revision INTEGER NOT NULL DEFAULT 0
);
