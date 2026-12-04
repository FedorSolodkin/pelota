// End-to-end chain on HighLevel *test-mode* records, shaped like the already
// paid sandbox invoice INV-000002 ($196.75 website deposit). HighLevel itself is
// simulated here; the same chain must still be run against the staging Worker
// with the real test key before any claim of a working integration.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {clientsApi} from '../clients-api.mjs';
import {reconcileDuePayments} from '../deal-sync/scheduler.mjs';

const DEAL='22222222-2222-4222-8222-222222222222',CONTACT='fixtureContact',INV='6b0fd6e09ac2380e3afe5f58',TX='fixtureTx',OWNER='owner@example.com';
function setup(mode){
 const sql=new DatabaseSync(':memory:');
 for(const f of ['schema.sql','clients-schema.sql','deal-sync/schema.sql','deal-sync/payment-snapshots.sql','deal-sync/subscription-snapshots.sql','deal-sync/document-snapshots.sql','deal-sync/binding-audit.sql','deal-sync/decisions-schema.sql'])sql.exec(readFileSync(new URL('../'+f,import.meta.url),'utf8'));
 sql.prepare("INSERT INTO clients(id,company,highlevel_id,package_type,owner,reserved_until,created_at,updated_at) VALUES(?,'Sandbox fixture',?,'website',?,99999,1,1)").run(DEAL,CONTACT,OWNER);
 const DB={prepare(q){const st=sql.prepare(q);return {bind(...a){return {async first(){return st.get(...a)||null},async all(){return {results:st.all(...a)}},async run(){return {meta:{changes:Number(st.run(...a).changes)}}},_exec(){return {meta:{changes:Number(st.run(...a).changes)}}}}}}},async batch(s){sql.exec('BEGIN');try{const o=s.map(x=>x._exec());sql.exec('COMMIT');return o}catch(e){sql.exec('ROLLBACK');throw e}}};
 const env={DB,...(mode?{EVIDENCE_MODE:mode}:{}),OWNER_EMAIL:OWNER,EVIDENCE_BINDING_ENABLED:'true',SYNC_SCHEDULER_ENABLED:'true',HIGHLEVEL_API_TOKEN:'sandbox-read',HIGHLEVEL_LOCATION_ID:'loc'};
 const api=async(path,data,now=1000)=>{const url=new URL('https://staging.example'+path);const res=await clientsApi(new Request(url,{method:data?'POST':'GET'}),env,OWNER,data,url,now);return {status:res.status,...await res.json()}};
 return {sql,env,api};
}
const base={altType:'location',altId:'loc',currency:'USD'};
function highLevel(){
 const state={
  invoice:{...base,_id:INV,invoiceNumber:2,contactDetails:{id:CONTACT},liveMode:false,status:'paid',amountPaid:196.75,total:196.75,amountDue:0,updatedAt:'2026-12-01T00:00:00Z'},
  tx:{...base,_id:TX,contactId:CONTACT,liveMode:false,entityType:'invoice',entityId:INV,entitySource:{type:'invoice',id:INV},status:'succeeded',amount:196.75,amountRefunded:0},
  doc:{_id:'csa',name:'Client Service Agreement - Sandbox',locationId:'loc',deleted:false,isExpired:false,status:'sent',links:[{entityName:'contacts',referenceId:'link',documentId:'csa',recipientCategory:'recipient',deleted:false,recipientId:CONTACT}],recipients:[{id:CONTACT,role:'signer',hasCompleted:false}]},
  offline:false,writes:0
 };
 const prior=globalThis.fetch;
 globalThis.fetch=async(url,opt={})=>{
  if(opt.method&&opt.method!=='GET'){state.writes++;throw Error('no writes expected')}
  if(state.offline)throw Error('network down');
  const u=new URL(url);
  if(u.pathname==='/invoices/'+INV)return Response.json(state.invoice);
  if(u.pathname==='/payments/transactions/'+TX)return Response.json(state.tx);
  if(u.pathname==='/proposals/document')return Response.json({documents:[state.doc]});
  return new Response('not found',{status:404});
 };
 return {state,restore(){globalThis.fetch=prior}};
}
const bindInvoice=(api,mode=false)=>api('/api/client-evidence-bind',{clientId:DEAL,version:1,kind:'invoice',invoiceId:INV,transactionId:TX,event:'deposit_paid',liveMode:mode,attested:true});

test('test mode: bound sandbox invoice is confirmed only after reconciliation and is labelled as test',async()=>{
 const {env,api}=setup('test'),hl=highLevel();
 try{
  assert.equal((await bindInvoice(api)).status,'pending');
  let card=await api('/api/client-deal-streams?id='+DEAL,null,1001);
  assert.equal(card.evidence_mode,'test');
  assert.equal(card.streams.confirmedDeposit,false,'binding alone must not confirm payment');
  assert.equal(card.streams.paymentUnverified,true);
  assert.deepEqual(await reconcileDuePayments(env,1002),{checked:1,errors:0});
  card=await api('/api/client-deal-streams?id='+DEAL,null,1003);
  assert.equal(card.streams.confirmedDeposit,true);
  assert.equal(card.streams.confirmedWebsitePayment,false,'a deposit is not full payment');
  assert.equal(card.streams.website,'in_development');
  assert.equal(hl.state.writes,0);
 }finally{hl.restore()}
});

test('test mode: refund, HighLevel outage and stale data each withdraw the confirmation',async()=>{
 const {env,api}=setup('test'),hl=highLevel();
 try{
  await bindInvoice(api);await reconcileDuePayments(env,1000);
  assert.equal((await api('/api/client-deal-streams?id='+DEAL,null,1001)).streams.confirmedDeposit,true);
  hl.state.tx={...hl.state.tx,amountRefunded:50};await reconcileDuePayments(env,1700);
  let s=(await api('/api/client-deal-streams?id='+DEAL,null,1701)).streams;assert.equal(s.confirmedDeposit,false);assert.equal(s.paymentUnverified,true);
  hl.state.tx={...hl.state.tx,amountRefunded:0};hl.state.offline=true;await reconcileDuePayments(env,2400);
  s=(await api('/api/client-deal-streams?id='+DEAL,null,2401)).streams;assert.equal(s.confirmedDeposit,false);
  hl.state.offline=false;await reconcileDuePayments(env,3100);
  assert.equal((await api('/api/client-deal-streams?id='+DEAL,null,3101)).streams.confirmedDeposit,true);
  // Scheduler stops: the last confirmation expires after 15 minutes.
  assert.equal((await api('/api/client-deal-streams?id='+DEAL,null,3100+901)).streams.confirmedDeposit,false);
  const health=await api('/api/client-sync-health?id='+DEAL,null,4100);assert.equal(health.evidence_mode,'test');assert.equal(health.groups[0].items.length,1);
 }finally{hl.restore()}
});

test('test mode: a sent contract is shown as sent and awaiting signature, then signed, without a false review warning',async()=>{
 const {env,api}=setup('test'),hl=highLevel();
 try{
  assert.equal((await api('/api/client-evidence-bind',{clientId:DEAL,version:1,kind:'document',documentId:'csa',documentName:hl.state.doc.name,liveMode:false,attested:true})).status,'pending');
  await reconcileDuePayments(env,1000);
  let s=(await api('/api/client-deal-streams?id='+DEAL,null,1001)).streams;
  assert.equal(s.confirmedContractSent,true);assert.equal(s.confirmedContractSignature,false);assert.equal(s.documentsUnverified,false);assert.equal(s.website,'contract_sent');
  hl.state.doc={...hl.state.doc,status:'completed',recipients:[{id:CONTACT,role:'signer',hasCompleted:true,signedDate:'2026-12-02T00:00:00Z'}]};
  await reconcileDuePayments(env,1700);
  s=(await api('/api/client-deal-streams?id='+DEAL,null,1701)).streams;
  assert.equal(s.confirmedContractSignature,true);assert.equal(s.website,'contract_signed');
  // A voided/expired document is a discrepancy, not "awaiting signature".
  hl.state.doc={...hl.state.doc,isExpired:true};await reconcileDuePayments(env,2400);
  s=(await api('/api/client-deal-streams?id='+DEAL,null,2401)).streams;
  assert.equal(s.confirmedContractSignature,false);assert.equal(s.documentsUnverified,true);
 }finally{hl.restore()}
});

test('one deal progresses from operator approval to signed contract and confirmed deposit',async()=>{
 const {env,api,sql}=setup('test'),hl=highLevel();
 const evidenceFetch=globalThis.fetch;
 const sentTags=[];
 Object.assign(env,{GHL_DECISIONS_ENABLED:'true',GHL_DECISIONS_ALLOWED:'website_agreed',HIGHLEVEL_WRITE_TOKEN:'mock-write'});
 globalThis.fetch=async (url,options)=>{
  const path=new URL(url).pathname;
  if(path==='/contacts/'+CONTACT){
   return Response.json({contact:{id:CONTACT,locationId:'loc',firstName:'Test',lastName:'Client',email:'client@example.invalid',dnd:false,tags:[...sentTags]}});
  }
  if(path==='/contacts/'+CONTACT+'/tags'){
   assert.equal(options.method,'POST');
   assert.deepEqual(JSON.parse(options.body),{tags:['peloni-deal-website-agreed']});
   sentTags.push('peloni-deal-website-agreed');
   return Response.json({tags:[...sentTags],tagsAdded:[...sentTags]});
  }
  return evidenceFetch(url,options);
 };
 try{
  const path='/api/client-deal-streams?id='+DEAL;
  const preview=await api('/api/client-decision-preview',{id:DEAL,action:'website_agreed'},1000);
  assert.match(preview.preview.effect,/OPS-01/);
  assert.equal(sentTags.length,0);
  const confirm={id:DEAL,decision_id:preview.decision_id};
  assert.equal((await api('/api/client-decision-confirm',confirm,1001)).ok,true);
  assert.equal((await api('/api/client-decision-confirm',confirm,1002)).status,409);
  assert.equal(sentTags.length,1);
  assert.equal((await api(path,null,1002)).streams.website,'agreed');

  const document={clientId:DEAL,version:1,kind:'document',documentId:'csa',documentName:hl.state.doc.name,liveMode:false,attested:true};
  assert.equal((await api('/api/client-evidence-bind',document,1003)).status,'pending');
  await reconcileDuePayments(env,1004);
  let card=await api(path,null,1005);
  assert.equal(card.streams.confirmedContractSent,true);
  assert.equal(card.streams.confirmedContractSignature,false);
  hl.state.doc={...hl.state.doc,status:'completed',recipients:[{id:CONTACT,role:'signer',hasCompleted:true,signedDate:'2026-12-02T00:00:00Z'}]};
  await reconcileDuePayments(env,1700);

  assert.equal((await bindInvoice(api)).status,'pending');
  card=await api(path,null,1701);
  assert.equal(card.streams.confirmedContractSignature,true);
  assert.equal(card.streams.confirmedDeposit,false);
  await reconcileDuePayments(env,1702);
  card=await api(path,null,1703);
  assert.equal(card.evidence_mode,'test');
  assert.equal(card.streams.confirmedContractSignature,true);
  assert.equal(card.streams.confirmedDeposit,true);
  assert.equal(card.streams.confirmedWebsitePayment,false);
  assert.equal(card.complete,false);
  assert.equal(hl.state.writes,0);
 }finally{hl.restore();sql.close()}
});

test('production mode never binds, reconciles or displays test-mode records',async()=>{
 const {sql,env,api}=setup(undefined),hl=highLevel();
 try{
  assert.equal((await bindInvoice(api,false)).status,409);
  // Even a test row written directly is invisible to a live deployment.
  sql.prepare("INSERT INTO payment_snapshots(invoice_id,transaction_id,deal_id,contact_id,package_type,event,amount_cents,live_mode,status,checked_at) VALUES(?,?,?,?,'website','deposit_paid',19675,0,'confirmed',1000)").run(INV,TX,DEAL,CONTACT);
  assert.deepEqual(await reconcileDuePayments(env,1000),{checked:0,errors:0});
  const card=await api('/api/client-deal-streams?id='+DEAL,null,1001);
  assert.equal(card.evidence_mode,'live');assert.equal(card.streams,null);
 }finally{hl.restore()}
});

test('a misconfigured evidence mode fails closed instead of guessing',async()=>{
 const {api}=setup('staging');
 assert.equal((await api('/api/client-deal-streams?id='+DEAL,null,1001)).status,503);
});
