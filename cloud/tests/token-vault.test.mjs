import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sealSandboxToken,openSandboxToken,refreshSandboxToken,refreshSandboxTokenIfDue,sandboxTokenStore,initializeSandboxToken} from '../deal-sync/token-vault.mjs';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
const secret=btoa('x'.repeat(32));
const sample={locationId:'ib6lBdH2wHHOrNYybOEo',userType:'Location',scope:'invoices.readonly oauth.readonly',access_token:'access-secret',refresh_token:'refresh-secret',expires_in:3600};
test('vault authenticates ciphertext and rejects a different location or scope',async()=>{
 const row=await sealSandboxToken(sample,secret,100);
 assert(!JSON.stringify(row).includes('secret'));
 assert.equal((await openSandboxToken(row,secret)).expires_at,3700);
 await assert.rejects(openSandboxToken(row,btoa('y'.repeat(32))));
 await assert.rejects(sealSandboxToken({...sample,locationId:'production'},secret,100));
 await assert.rejects(sealSandboxToken({...sample,scope:'invoices.readonly contacts.write'},secret,100));
});
test('scheduled refresh skips absent, unavailable, and fresh tokens',async()=>{
 const env={TEST_TOKEN_KEY:secret};
 assert.deepEqual(await refreshSandboxTokenIfDue(env,{read:async()=>null},{now:()=>100}),{status:'unavailable'});
 const row={...await sealSandboxToken({...sample,expires_in:10000},secret,100),status:'ready'};
 assert.deepEqual(await refreshSandboxTokenIfDue(env,{read:async()=>row},{now:()=>100}),{status:'not_due'});
 assert.deepEqual(await refreshSandboxTokenIfDue(env,{read:async()=>({...row,status:'refreshing'})},{now:()=>100}),{status:'unavailable'});
});
test('database claim cannot run two refreshes or revive an uncertain rotation',async()=>{
 const sql=new DatabaseSync(':memory:');sql.exec(readFileSync(new URL('../deal-sync/token-vault.sql',import.meta.url),'utf8'));
 const initial=await sealSandboxToken(sample,secret,100);
 const db={prepare(q){const stmt=sql.prepare(q);return {first:async()=>stmt.get()||null,bind(...args){return {run:async()=>({meta:{changes:Number(stmt.run(...args).changes)}})}}}}};
 const store=sandboxTokenStore(db);assert.equal(await initializeSandboxToken(sample,secret,store,100),true);assert.equal(await initializeSandboxToken({...sample,access_token:'replacement'},secret,store,100),false);
 const first=await store.claim();assert(first);assert.equal((await openSandboxToken(first,secret)).access_token,'access-secret');assert.equal(await store.claim(),null);
 await store.fail(first.revision);assert.equal(await store.claim(),null);
 assert.equal(await store.complete(first.revision,initial),false);
});
test('refresh consumes one claim, persists rotation and fails closed on uncertain outcome',async()=>{
 let row={...await sealSandboxToken(sample,secret,100),revision:0,status:'ready'};
 const store={claim:async()=>{if(row.status!=='ready')return null;row.status='refreshing';row.revision++;return {...row}},complete:async(rev,value)=>{if(row.revision!==rev||row.status!=='refreshing')return false;Object.assign(row,value,{status:'ready'});return true},fail:async()=>{row.status='reconnect_required'}};
 const env={OAUTH_CLIENT_ID:'client',OAUTH_CLIENT_SECRET:'secret',TEST_TOKEN_KEY:secret};
 const success=await refreshSandboxToken(env,store,{now:()=>200,request:async(_url,opt)=>{assert.equal(opt.body.get('grant_type'),'refresh_token');return Response.json({...sample,access_token:'new-access',refresh_token:'new-refresh'})}});
 assert.equal(success.status,'ready');assert.equal((await openSandboxToken(row,secret)).refresh_token,'new-refresh');
 const failed=await refreshSandboxToken(env,store,{request:async()=>{throw Error('network')}});
 assert.equal(failed.status,'reconnect_required');assert.equal((await refreshSandboxToken(env,store)).status,'unavailable');
});
