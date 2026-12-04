import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {reconcileDuePayments} from '../deal-sync/scheduler.mjs';
import {projectContact} from '../deal-sync/store.mjs';
test('isolated reconciliation keeps website and AI separate and retracts stale proofs',async()=>{
 const sql=new DatabaseSync(':memory:');for(const file of ['deal-sync/schema.sql','deal-sync/payment-snapshots.sql','deal-sync/subscription-snapshots.sql','deal-sync/document-snapshots.sql'])sql.exec(readFileSync(new URL('../'+file,import.meta.url),'utf8'));
 sql.prepare("INSERT INTO payment_snapshots(invoice_id,transaction_id,deal_id,contact_id,package_type,event,amount_cents,live_mode) VALUES('inv','webtx','deal','c','webai','final_paid',74775,1)").run();
 sql.prepare("INSERT INTO subscription_snapshots(subscription_id,provider_subscription_id,transaction_id,deal_id,contact_id,package_type,amount_cents,live_mode) VALUES('sub','provider','aitx','deal','c','webai',44900,1)").run();
 const db={prepare(q){const stmt=sql.prepare(q);return {bind(...v){return {async first(){return stmt.get(...v)||null},async all(){return {results:stmt.all(...v)}},async run(){return {meta:{changes:Number(stmt.run(...v).changes)}}}}}}}};
 const env={DB:db,HIGHLEVEL_API_TOKEN:'test',HIGHLEVEL_LOCATION_ID:'loc'},common={altType:'location',altId:'loc',contactId:'c',liveMode:true,currency:'USD'};
 let invoice={...common,_id:'inv',contactDetails:{id:'c'},status:'paid',amountPaid:747.75,total:747.75,amountDue:0,updatedAt:'2026-12-03T00:00:00Z'},webtx={...common,_id:'webtx',entityType:'invoice',entityId:'inv',entitySource:{type:'invoice',id:'inv'},status:'succeeded',amount:747.75,amountRefunded:0},sub={...common,_id:'sub',subscriptionId:'provider',status:'active',amount:449},aitx={...common,_id:'aitx',subscriptionId:'provider',status:'succeeded',amount:449,amountRefunded:0};
 const original=globalThis.fetch;globalThis.fetch=async url=>{const id=new URL(url).pathname.split('/').pop();return Response.json(({inv:invoice,webtx,sub,aitx})[id])};
 try{
  assert.deepEqual(await reconcileDuePayments(env,1000),{checked:2,errors:0});let state=await projectContact(db,'c',{dealId:'deal',packageType:'webai',now:1001});assert.equal(state.websitePaid,false);assert.equal(state.aiPaid,true);
  webtx={...webtx,amountRefunded:10};await reconcileDuePayments(env,1900);state=await projectContact(db,'c',{dealId:'deal',packageType:'webai',now:1901});assert.equal(state.websitePaid,false);assert.equal(state.aiPaid,true);
  sub={...sub,status:'canceled'};await reconcileDuePayments(env,2800);state=await projectContact(db,'c',{dealId:'deal',packageType:'webai',now:2801});assert.equal(state.websitePaid,false);assert.equal(state.aiPaid,false);assert.equal(state.subscriptionUnverified,true);
 }finally{globalThis.fetch=original}
});
