// One deployment observes exactly one HighLevel payment mode.
// Production never sets EVIDENCE_MODE and therefore only ever reads live records.
// A staging Worker may set EVIDENCE_MODE="test" to run the full binding ->
// reconciliation -> card chain on HighLevel test-mode records (e.g. INV-000002).
// Test-mode evidence is never mixed with live evidence and is always labelled.
export function evidenceLiveMode(env){
 const mode=env?.EVIDENCE_MODE;
 if(mode===undefined||mode===null||mode===''||mode==='live')return true;
 if(mode==='test')return false;
 // An unexpected value must not silently fall back to either mode.
 throw Error('invalid EVIDENCE_MODE');
}
export const evidenceModeName=liveMode=>liveMode?'live':'test';
// A production deployment can still run one owner-marked "test deal": only
// that card reads HighLevel test-mode records, every other card stays live.
// The switch needs TEST_DEALS_ENABLED="true" and clients.test_deal=1; a staging
// deployment (already test) is unaffected.
export function dealLiveMode(env,client){
 const base=evidenceLiveMode(env);
 if(base&&Number(client?.test_deal)===1&&env?.TEST_DEALS_ENABLED!=='true')throw Error('test deal mode disabled');
 return base&&!(env?.TEST_DEALS_ENABLED==='true'&&Number(client?.test_deal)===1);
}
export const testDealsEnabled=env=>env?.TEST_DEALS_ENABLED==='true'&&evidenceLiveMode(env);
