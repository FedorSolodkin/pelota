import {test} from 'node:test';
import assert from 'node:assert/strict';
import {testOAuthStart} from '../deal-sync/test-oauth-start.mjs';
import {testOAuthCallback} from '../deal-sync/test-oauth-callback.mjs';
const testEnv={TEST_LOCATION_ID:'ib6lBdH2wHHOrNYybOEo',TEST_APP_ID:'6b113e85179caf1c4b039d3f',OAUTH_INSTALL_URL:'https://marketplace.gohighlevel.com/v2/oauth/chooselocation?response_type=code&redirect_uri=https%3A%2F%2Fpeloni-crm-webhook-test.shortsmaestro4.workers.dev%2Foauth%2Fcallback&client_id=6b113e85179caf1c4b039d3f-mx7ex8t2&scope=invoices.readonly%20oauth.write&version_id=6b113e85179caf1c4b039d3f'};

test('OAuth start issues a short-lived cookie and stores only a hash',async()=>{
 let saved;
 const req=new Request('https://sandbox.example/oauth/start',{method:'POST'});
 const r=await testOAuthStart(req,testEnv,{storeState:async(...v)=>saved=v});
 assert.equal(r.status,303);
 const state=new URL(r.headers.get('location')).searchParams.get('state');
 assert.match(state,/^[a-f0-9]{64}$/);assert.notEqual(saved[0],state);assert.equal(saved[0].length,64);
 assert(saved[1]>Date.now());assert.match(r.headers.get('set-cookie'),/HttpOnly; SameSite=Lax/);
 assert.equal((await testOAuthStart(req,{OAUTH_INSTALL_URL:'https://attacker.example/oauth/chooselocation'},{storeState:async()=>{throw Error()}})).status,503);
 assert.equal((await testOAuthStart(req,{OAUTH_INSTALL_URL:'https://marketplace.gohighlevel.com/oauth/chooselocation?state=x'},{storeState:async()=>{}})).status,503);
 for(const badUrl of [testEnv.OAUTH_INSTALL_URL.replace('invoices.readonly','contacts.readonly'),testEnv.OAUTH_INSTALL_URL+'&scope=invoices.readonly',testEnv.OAUTH_INSTALL_URL.replace('peloni-crm-webhook-test.shortsmaestro4.workers.dev','example.com')]){
  assert.equal((await testOAuthStart(req,{...testEnv,OAUTH_INSTALL_URL:badUrl},{storeState:async()=>{}})).status,503);
 }
 assert.equal((await testOAuthStart(req,{...testEnv,TEST_LOCATION_ID:'production'},{storeState:async()=>{}})).status,503);
});

test('OAuth start and callback bind the same state and reject reuse',async()=>{
 const states=new Map();
 const start=await testOAuthStart(new Request('https://sandbox.example/oauth/start',{method:'POST'}),
  testEnv,
  {storeState:async(hash,expires)=>states.set(hash,expires)});
 const state=new URL(start.headers.get('location')).searchParams.get('state');
 const req=new Request(`https://sandbox.example/oauth/callback?code=abc&state=${state}`,{headers:{cookie:start.headers.get('set-cookie').split(';')[0]}});
 const opts={claimState:async(hash)=>{const expiry=states.get(hash);states.delete(hash);return expiry>Date.now()},exchange:async()=>Response.json({locationId:'sandbox',userType:'Location',scope:'invoices.readonly oauth.write',access_token:'test-secret'})};
 const env={OAUTH_CLIENT_ID:'test',OAUTH_CLIENT_SECRET:'secret',TEST_LOCATION_ID:'sandbox'};
 assert.equal((await testOAuthCallback(req,env,opts)).status,200);
 assert.equal((await testOAuthCallback(req,env,opts)).status,400);
});

test('sandbox installation link is fixed to the test location and app',async()=>{
 const req=new Request('https://sandbox.example/oauth/start',{method:'POST'}), app='6b113e85179caf1c4b039d3f', location='ib6lBdH2wHHOrNYybOEo';
 const env={TEST_LOCATION_ID:location,TEST_APP_ID:app,OAUTH_INSTALL_URL:`https://app.gohighlevel.com/v2/location/${location}/integration/${app}/versions/${app}`};
 assert.equal((await testOAuthStart(req,env,{storeState:async()=>{}})).status,303);
 assert.equal((await testOAuthStart(req,{...env,TEST_LOCATION_ID:'production'},{storeState:async()=>{}})).status,503);
 assert.equal((await testOAuthStart(req,{...env,OAUTH_INSTALL_URL:env.OAUTH_INSTALL_URL+'?redirect=https://attacker.example'},{storeState:async()=>{}})).status,503);
});
