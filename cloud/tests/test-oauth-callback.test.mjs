import {test} from 'node:test';
import assert from 'node:assert/strict';
import {testOAuthCallback} from '../deal-sync/test-oauth-callback.mjs';

test('sandbox OAuth callback rejects missing state, replay, and a different location',async()=>{
 const state='a'.repeat(48),env={OAUTH_CLIENT_ID:'client',OAUTH_CLIENT_SECRET:'never-return-this',TEST_LOCATION_ID:'sandbox'};let claimed=false,calls=0;
 const opts={claimState:async()=>{if(claimed)return false;claimed=true;return true},exchange:async(_url,options)=>{calls++;assert.equal(options.body.get('grant_type'),'authorization_code');assert.equal(options.body.get('user_type'),'Location');return Response.json({locationId:'sandbox',userType:'Location',scope:'invoices.readonly oauth.write',access_token:'never-store-this'})}};
 const request=(s=state,cookie=state)=>new Request('https://example.test/oauth/callback?code=abc&state='+s,{headers:{cookie:'peloni_test_oauth='+cookie}});
 assert.equal((await testOAuthCallback(request(state,'different'),env,opts)).status,400);assert.equal(calls,0);
 const success=await testOAuthCallback(request(),env,opts);assert.equal(success.status,200);assert(!((await success.text()).includes('never')));
 assert.equal((await testOAuthCallback(request(),env,opts)).status,400);assert.equal(calls,1);
 const bad=await testOAuthCallback(request(),env,{claimState:async()=>true,exchange:async()=>Response.json({locationId:'production',access_token:'secret'})});assert.equal(bad.status,403);
 const diagnostics=await bad.text();assert.match(diagnostics,/location/);assert(!diagnostics.includes('production'));assert(!diagnostics.includes('secret'));
 const company=await testOAuthCallback(request(),env,{claimState:async()=>true,exchange:async()=>Response.json({userType:'Company',scope:'invoices.readonly',access_token:'secret'})});assert.match(await company.text(),/exchange not confirmed/);
 const wrongType=await testOAuthCallback(request(),env,{claimState:async()=>true,requireCompany:true,exchange:async()=>Response.json({locationId:'sandbox',userType:'Location',scope:'invoices.readonly oauth.write',access_token:'secret'})});assert.equal(wrongType.status,403);
 for(const extra of [{userType:'Company',scope:'invoices.readonly'},{userType:'Location',scope:'invoices.readonly contacts.write'},{userType:'Location'}])assert.equal((await testOAuthCallback(request(),env,{claimState:async()=>true,exchange:async()=>Response.json({locationId:'sandbox',access_token:'secret',...extra})})).status,403);
});

test('callback exchanges only the configured sandbox company token',async()=>{
 const state='a'.repeat(48), req=new Request('https://example.test/oauth/callback?code=abc&state='+state,{headers:{cookie:'peloni_test_oauth='+state}});
 const env={OAUTH_CLIENT_ID:'client',OAUTH_CLIENT_SECRET:'secret',TEST_COMPANY_ID:'9mOdYSSrjwHQ6ohsVj5a',TEST_LOCATION_ID:'ib6lBdH2wHHOrNYybOEo'};
 let calls=0,saved=0;
 const response=await testOAuthCallback(req,env,{claimState:async()=>true,onValidated:async data=>{saved++;assert.equal(data.locationId,env.TEST_LOCATION_ID);return true},exchange:async(url)=>{calls++;return Response.json(url.endsWith('/oauth/token')?{userType:'Company',companyId:env.TEST_COMPANY_ID,scope:'invoices.readonly oauth.write',access_token:'secret'}:url.includes('/invoices/')?{invoices:[{altId:env.TEST_LOCATION_ID,altType:'location',status:'draft',invoiceNumber:1}]}:{userType:'Location',companyId:env.TEST_COMPANY_ID,locationId:env.TEST_LOCATION_ID,scope:'invoices.readonly oauth.readonly',access_token:'secret'})}});
 assert.equal(response.status,200);assert.equal(calls,3);assert.equal(saved,1);assert(!(await response.text()).includes('secret'));
});
