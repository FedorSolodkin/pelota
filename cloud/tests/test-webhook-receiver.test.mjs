import {test} from 'node:test';
import assert from 'node:assert/strict';
import {receiveTestWebhook} from '../deal-sync/test-webhook-receiver.mjs';
import {verifyMarketplaceSignature} from '../deal-sync/webhook-signature.mjs';

test('test webhook verifies exact signed bytes, confines scope, and stores no payload',async()=>{
 const pair=await crypto.subtle.generateKey({name:'Ed25519'},true,['sign','verify']);
 const pub=Buffer.from(await crypto.subtle.exportKey('spki',pair.publicKey)).toString('base64');
 const records=[];const opts={locationId:'loc',store:async r=>records.push(r),verify:(b,s)=>verifyMarketplaceSignature(b,s,pub)};
 async function send(payload,alter=false){const bytes=new TextEncoder().encode(JSON.stringify(payload));const sig=Buffer.from(await crypto.subtle.sign('Ed25519',pair.privateKey,bytes)).toString('base64');return receiveTestWebhook(new Request('https://test.invalid/',{method:'POST',headers:{'x-ghl-signature':sig},body:alter?new TextEncoder().encode(JSON.stringify({...payload,altered:true})):bytes}),opts)}
 const valid={altType:'location',altId:'loc',liveMode:false,private:'never stored'};
 assert.equal((await send(valid,true)).status,401);assert.equal((await send({...valid,liveMode:true})).status,403);assert.equal((await send({...valid,altId:'other'})).status,403);assert.equal((await send(valid)).status,202);
 assert.equal(records.length,1);assert.deepEqual(Object.keys(records[0]).sort(),['digest','kind','receivedAt']);assert(!JSON.stringify(records).includes('never stored'));
 assert.equal((await receiveTestWebhook(new Request('https://test.invalid/'),opts)).status,405);
 assert.equal((await receiveTestWebhook(new Request('https://test.invalid/',{method:'POST',headers:{'content-length':'65537'},body:'x'}),opts)).status,413);
});

test('installation event is accepted only for the exact test app and sandbox',async()=>{
 const stored=[];const id='ib6lBdH2wHHOrNYybOEo',appId='6b113e85179caf1c4b039d3f';
 const opts={locationId:id,store:async r=>stored.push(r),verify:async()=>true};
 const send=(payload)=>receiveTestWebhook(new Request('https://test.invalid/',{method:'POST',body:JSON.stringify(payload)}),opts);
 const event={type:'INSTALL',installType:'Location',locationId:id,appId};
 assert.equal((await send({...event,appId:'other'})).status,403);
 assert.equal((await send({...event,locationId:'other'})).status,403);
 assert.equal((await send(event)).status,202);
 assert.equal(stored[0].kind,'test_install_observation');
});

test('only a draft creation from the exact sandbox accepts liveMode true, never a payment',async()=>{
 const stored=[];const id='ib6lBdH2wHHOrNYybOEo';const opts={locationId:id,store:async r=>stored.push(r),verify:async()=>true};
 const send=(payload)=>receiveTestWebhook(new Request('https://test.invalid/',{method:'POST',body:JSON.stringify(payload)}),opts);
 const draft={type:'InvoiceCreate',status:'draft',altType:'location',altId:id,liveMode:true};
 assert.equal((await send(draft)).status,202);
 assert.equal((await send({...draft,type:'InvoicePaid'})).status,403);
 assert.equal((await send({...draft,status:'paid'})).status,403);
 assert.equal((await send({...draft,altId:'other'})).status,403);
 assert.equal(stored.length,1);
});
