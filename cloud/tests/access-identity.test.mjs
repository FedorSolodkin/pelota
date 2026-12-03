import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sandboxOwner} from '../deal-sync/access-identity.mjs';
import {sandboxVaultOAuth} from '../deal-sync/sandbox-vault-oauth.mjs';
const b64url=bytes=>Buffer.from(bytes).toString('base64url');
test('sandbox owner guard requires a valid, current Access JWT for the configured owner',async()=>{
 const pair=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
 const jwk=await crypto.subtle.exportKey('jwk',pair.publicKey);jwk.kid='test';
 const env={ACCESS_TEAM_DOMAIN:'team.example',ACCESS_AUD:'aud',OWNER_EMAIL:'owner@example.test'};
 const options={now:()=>100,request:async()=>Response.json({keys:[jwk]})};
 const make=async payload=>{const h=b64url(JSON.stringify({alg:'RS256',kid:'test'})),p=b64url(JSON.stringify(payload));const sig=await crypto.subtle.sign('RSASSA-PKCS1-v1_5',pair.privateKey,new TextEncoder().encode(`${h}.${p}`));return new Request('https://sandbox.example/',{headers:{'Cf-Access-Jwt-Assertion':`${h}.${p}.${b64url(sig)}`}})};
 const claims={iss:'https://team.example',aud:['aud'],exp:200,email:'OWNER@example.test'};
 assert.equal(await sandboxOwner(await make(claims),env,options),true);
 for(const change of [{email:'other@example.test'},{aud:['wrong']},{iss:'https://other.example'},{exp:99},{nbf:101}])assert.equal(await sandboxOwner(await make({...claims,...change}),env,options),false);
 assert.equal(await sandboxOwner(new Request('https://sandbox.example/'),env,options),false);
 const unauth=await sandboxVaultOAuth(new Request('https://peloni-crm-webhook-test.shortsmaestro4.workers.dev/oauth/start',{method:'POST'}),{...env,TEST_TOKEN_KEY:'configured'},{identity:options,state:{}});
 assert.equal(unauth.status,403);
});
