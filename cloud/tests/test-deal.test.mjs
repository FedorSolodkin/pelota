// A production deployment can run one owner-marked "test deal" on HighLevel
// test-mode records while every other card stays strictly live.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {clientsApi} from '../clients-api.mjs';
import {reconcileDuePayments} from '../deal-sync/scheduler.mjs';

const DEAL='33333333-3333-4333-8333-333333333333',LIVE='44444444-4444-4444-8444-444444444444',CONTACT='testContact',LIVE_CONTACT='liveContact',INV='testInvoice',TX='testTx',OWNER='owner@example.com';
function setup(extra={}){
 const sql=new DatabaseSync(':memory:');
 for(const f of ['schema.sql','clients-schema.sql','deal-sync/schema.sql','deal-sync/payment-snapshots.sql','deal-sync/subscription-snapshots.sql','deal-sync/document-snapshots.sql','deal-sync/binding-audit.sql','deal-sync/decisions-schema.sql'])sql.exec(readFileSync(new URL('../'+f,import.meta.url),'utf8'));
 sql.prepare("INSERT INTO clients(id,company,highlevel_id,package_type,owner,reserved_until,created_at,updated_at) VALUES(?,'E2E test deal',?,'website',?,99999,1,1)").run(DEAL,CONTACT,OWNER);
 sql.prepare("INSERT INTO clients(id,company,highlevel_id,package_type,owner,reserved_until,created_at,updated_at) VALUES(?,'Real client',?,'website',?,99999,1,1)").run(LIVE,LIVE_CONTACT,OWNER);
 const DB={prepare(q){const st=sql.prepare(q);return {bind(...a){return {async first(){return st.get(...a)||null},async all(){return {results:st.all(...a)}},async run(){return {meta:{changes:Number(st.run(...a).changes)}}},_exec(){return {meta:{changes:Number(st.run(...a).changes)}}}}}}},async batch(s){sql.exec('BEGIN');try{const o=s.map(x=>x._exec());sql.exec('COMMIT');return o}catch(e){sql.exec('ROLLBACK');throw e}}};
 // Production: EVIDENCE_MODE is not set.
 const env={DB,OWNER_EMAIL:OWNER,EVIDENCE_BINDING_ENABLED:'true',SYNC_SCHEDULER_ENABLED:'true',TEST_DEALS_ENABLED:'true',HIGHLEVEL_API_TOKEN:'read',HIGHLEVEL_LOCATION_ID:'loc',...extra};
 const api=async(path,data,now=1000,user=OWNER)=>{const url=new URL('https://operators.example'+path);const res=await clientsApi(new Request(url,{method:data?'POST':'GET'}),env,user,data,url,now);return {status:res.status,...await res.json()}};
 return {sql,env,api};
}
const base={altType:'location',altId:'loc',currency:'USD'};
function highLevel(){
 const state={
  invoice:{...base,_id:INV,invoiceNumber:22,contactDetails:{id:CONTACT},liveMode:false,status:'paid',amountPaid:196.75,total:196.75,amountDue:0,updatedAt:'2026-12-04T00:00:00Z'},
  tx:{...base,_id:TX,contactId:CONTACT,liveMode:false,entityType:'invoice',entityId:INV,entitySource:{type:'invoice',id:INV},status:'succeeded',amount:196.75,amountRefunded:0},
  writes:0
 };
 const prior=globalThis.fetch;
 globalThis.fetch=async(url,opt={})=>{
  if(opt.method&&opt.method!=='GET'){state.writes++;throw Error('no writes expected')}
  const u=new URL(url);
  if(u.pathname==='/invoices/'+INV)return Response.json(state.invoice);
  if(u.pathname==='/payments/transactions/'+TX)return Response.json(state.tx);
  return new Response('not found',{status:404});
 };
 return {state,restore(){globalThis.fetch=prior}};
}
const mark=(api,value=true,updated_at=1,now=1000,user=OWNER)=>api('/api/client-test-deal',{id:DEAL,test_deal:value,updated_at,confirm:true},now,user);
const bind=(api,version,liveMode=false,clientId=DEAL)=>api('/api/client-evidence-bind',{clientId,version,kind:'invoice',invoiceId:INV,transactionId:TX,event:'deposit_paid',liveMode,attested:true});

test('only the owner can mark a test deal, only when enabled and confirmed, and it is journalled',async()=>{
 const {sql,api}=setup();
 assert.equal((await mark(api,true,1,1000,'operator@example.com')).status,403);
 assert.equal((await api('/api/client-test-deal',{id:DEAL,test_deal:true,updated_at:1})).status,400,'confirmation required');
 assert.equal((await mark(api,true,0)).status,409,'stale card version');
 const r=await mark(api);assert.equal(r.ok,true);assert.equal(r.updated_at,1000);
 assert.equal(sql.prepare('SELECT test_deal FROM clients WHERE id=?').get(DEAL).test_deal,1);
 assert.equal(sql.prepare("SELECT count(*) n FROM client_events WHERE client_id=? AND kind='test_deal'").get(DEAL).n,1);
 assert.equal(sql.prepare('SELECT test_deal FROM clients WHERE id=?').get(LIVE).test_deal,0,'other cards stay live');
 const list=await api('/api/clients?q=');assert.equal(list.clients.find(c=>c.id===DEAL).test_deal,1);
 const status=await api('/api/client-evidence-bind-status?id='+DEAL);assert.equal(status.evidence_mode,'test');
 assert.equal((await api('/api/client-evidence-bind-status?id='+LIVE)).evidence_mode,'live');
 assert.equal((await api('/api/client-evidence-bind-status')).evidence_mode,'live');
});

test('test deals are unavailable unless switched on, and never on a staging deployment',async()=>{
 assert.equal((await mark(setup({TEST_DEALS_ENABLED:undefined}).api)).status,503);
 assert.equal((await mark(setup({EVIDENCE_MODE:'test'}).api)).status,503);
});

test('a marked card binds, reconciles and shows only test records; live cards are unaffected',async()=>{
 const {sql,env,api}=setup(),hl=highLevel();
 try{
  assert.equal((await bind(api,1)).status,409,'unmarked card refuses test records in production');
  await mark(api);
  assert.equal((await bind(api,1000,true)).status,409,'a test deal refuses live bindings');
  assert.equal((await bind(api,1000)).status,'pending');
  let card=await api('/api/client-deal-streams?id='+DEAL,null,1001);
  assert.equal(card.evidence_mode,'test');assert.equal(card.streams.confirmedDeposit,false);
  assert.deepEqual(await reconcileDuePayments(env,1002),{checked:1,errors:0});
  card=await api('/api/client-deal-streams?id='+DEAL,null,1003);
  assert.equal(card.streams.confirmedDeposit,true);assert.equal(card.streams.website,'in_development');
  assert.equal((await api('/api/client-sync-health?id='+DEAL,null,1004)).evidence_mode,'test');
  // A test row planted on a live card is never reconciled nor displayed.
  sql.prepare("INSERT INTO payment_snapshots(invoice_id,transaction_id,deal_id,contact_id,package_type,event,amount_cents,live_mode,status,checked_at) VALUES('other','otherTx',?,?,'website','deposit_paid',19675,0,'confirmed',1000)").run(LIVE,LIVE_CONTACT);
  assert.deepEqual(await reconcileDuePayments(env,1700),{checked:1,errors:0},'only the test deal row is due');
  const live=await api('/api/client-deal-streams?id='+LIVE,null,1701);
  assert.equal(live.evidence_mode,'live');assert.equal(live.streams,null);
  assert.equal(hl.state.writes,0);
 }finally{hl.restore();sql.close()}
});

test('the mode cannot change once a record is bound, and switching the feature off stops test reconciliation',async()=>{
 const {sql,env,api}=setup(),hl=highLevel();
 try{
  await mark(api);await bind(api,1000);
  assert.equal((await mark(api,false,1000,1100)).status,409,'cannot unmark after binding');
  env.TEST_DEALS_ENABLED='false';
  assert.deepEqual(await reconcileDuePayments(env,1200),{checked:0,errors:0});
  const card=await api('/api/client-deal-streams?id='+DEAL,null,1201);
  assert.equal(card.evidence_mode,'live','feature off: the card falls back to live and shows nothing');
  assert.equal(card.streams,null);
 }finally{hl.restore();sql.close()}
});

test('a test deal unmarked before binding returns to live',async()=>{
 const {api}=setup();
 const r=await mark(api);assert.equal((await mark(api,false,r.updated_at,1001)).ok,true);
 assert.equal((await api('/api/client-evidence-bind-status?id='+DEAL)).evidence_mode,'live');
});

test('website approval on a test deal accepts a confirmed test deposit; a live card still needs a live one',async()=>{
 const {env,api}=setup({GHL_DECISIONS_ENABLED:'true',GHL_DECISIONS_ALLOWED:'website_approved',HIGHLEVEL_WRITE_TOKEN:'w'}),hl=highLevel();
 const evidence=globalThis.fetch;
 globalThis.fetch=async(url,opt)=>{const p=new URL(url).pathname;if(p.startsWith('/contacts/')){const id=p.split('/')[2];return Response.json({contact:{id,locationId:'loc',firstName:'E2E',lastName:'Test',email:'t@example.invalid',tags:[]}})}return evidence(url,opt)};
 try{
  await mark(api);await bind(api,1000);await reconcileDuePayments(env,1001);
  const preview=await api('/api/client-decision-preview',{id:DEAL,action:'website_approved'},1002);
  assert.ok(preview.decision_id,JSON.stringify(preview));
  const live=await api('/api/client-decision-preview',{id:LIVE,action:'website_approved'},1003);
  assert.equal(live.status,409);assert.match(live.error,/предоплату/);
 }finally{globalThis.fetch=evidence;hl.restore()}
});
