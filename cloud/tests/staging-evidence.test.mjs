import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sandboxReadToken,stagingEvidenceEnv,reconcileStagingEvidence} from '../deal-sync/staging-evidence.mjs';
const sandbox={HIGHLEVEL_LOCATION_ID:'ib6lBdH2wHHOrNYybOEo',TEST_TOKEN_KEY:'k'};
const store=status=>({async read(){return status?{iv:'x',ciphertext:'y',status}:null}});
test('sandbox read token is used only for the sandbox location, a ready vault and an unexpired token',async()=>{
 const open=async()=>({access_token:'tok',expires_at:2000});
 assert.equal(await sandboxReadToken(sandbox,1000,{store:store('ready'),open}),'tok');
 assert.equal(await sandboxReadToken({...sandbox,HIGHLEVEL_LOCATION_ID:'b4RY8cIuenNge1EQfkVG'},1000,{store:store('ready'),open}),null);
 assert.equal(await sandboxReadToken(sandbox,1000,{store:store('reconnect_required'),open}),null);
 assert.equal(await sandboxReadToken(sandbox,1000,{store:store(null),open}),null);
 assert.equal(await sandboxReadToken(sandbox,1950,{store:store('ready'),open}),null);
 assert.equal(await sandboxReadToken(sandbox,1000,{store:store('ready'),open:async()=>{throw Error('bad key')}}),null);
});
test('staging cabinet environment is test mode with decisions and contact sync disabled',()=>{
 const e=stagingEvidenceEnv({GHL_DECISIONS_ENABLED:'true',GHL_DECISIONS_ALLOWED:'ai_off_confirmed',CONTACT_SYNC_ENABLED:'true',HIGHLEVEL_API_TOKEN:'contact'},'vault');
 assert.equal(e.EVIDENCE_MODE,'test');assert.equal(e.GHL_DECISIONS_ENABLED,'false');assert.equal(e.GHL_DECISIONS_ALLOWED,'');assert.equal(e.CONTACT_SYNC_ENABLED,'false');assert.equal(e.EVIDENCE_BINDING_ENABLED,'true');assert.equal(e.HIGHLEVEL_API_TOKEN,'vault');
 const without=stagingEvidenceEnv({HIGHLEVEL_API_TOKEN:'contact'},null);assert.equal(without.EVIDENCE_BINDING_ENABLED,'false');assert.equal(without.HIGHLEVEL_API_TOKEN,'contact');
});
test('staging reconciliation runs only when enabled and with a token, always in test mode',async()=>{
 let seen;const reconcile=async(env)=>{seen=env;return {checked:1,errors:0}};
 assert.equal((await reconcileStagingEvidence(sandbox,1000,{token:async()=>'tok',reconcile})).status,'disabled');
 assert.equal((await reconcileStagingEvidence({...sandbox,STAGING_EVIDENCE_SYNC:'true'},1000,{token:async()=>null,reconcile})).status,'token_unavailable');
 assert.equal(seen,undefined);
 assert.deepEqual(await reconcileStagingEvidence({...sandbox,STAGING_EVIDENCE_SYNC:'true'},1000,{token:async()=>'tok',reconcile}),{status:'ran',checked:1,errors:0});
 assert.equal(seen.EVIDENCE_MODE,'test');assert.equal(seen.HIGHLEVEL_API_TOKEN,'tok');
});
