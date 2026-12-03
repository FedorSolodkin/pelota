// Only hashes are persisted. A DELETE ... RETURNING makes state consumption
// atomic even when duplicate callbacks arrive concurrently.
export function testOAuthStateStore(db, now = Date.now) {
 return {
  async storeState(hash, expiresAt) {
   const current=now();
   if (!/^[a-f0-9]{64}$/.test(hash) || !Number.isSafeInteger(expiresAt) || expiresAt<=current || expiresAt>current+300000) throw Error('Invalid state');
   await db.prepare('DELETE FROM test_oauth_states WHERE expires_at <= ?').bind(current).run();
   const result=await db.prepare('INSERT INTO test_oauth_states(state_hash,expires_at) SELECT ?,? WHERE (SELECT COUNT(*) FROM test_oauth_states) < 50').bind(hash,expiresAt).run();
   if (result.meta.changes!==1) throw Error('State capacity reached');
  },
  async claimState(hash) {
   if (!/^[a-f0-9]{64}$/.test(hash)) return false;
   const result=await db.prepare('DELETE FROM test_oauth_states WHERE state_hash = ? AND expires_at > ? RETURNING state_hash').bind(hash,now()).first();
   return !!result;
  }
 };
}
