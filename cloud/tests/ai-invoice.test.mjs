// The monthly AI invoice from OPS-08 (HighLevel recurring invoice) proves the AI
// was paid for, on webai ($449) and standalone AI ($499) deals.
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
 sql.prepare("INSERT INTO clients(id,company,highlevel_id,package_type,owner,reserved_until,created_at,updated_at) VALUES(?,'E2E test deal',?,'webai',?,99999,1,1)").run(DEAL,CONTACT,OWNER);
 sql.prepare("INSERT INTO clients(id,company,highlevel_id,package_type,owner,reserved_until,created_at,updated_at) VALUES(?,'Real client',?,'website',?,99999,1,1)").run(LIVE,LIVE_CONTACT,OWNER);
 const DB={prepare(q){const st=sql.prepare(q);return {bind(...a){return {async first(){return st.get(...a)||null},async all(){return {results:st.all(...a)}},async run(){return {meta:{changes:Number(st.run(...a).changes)}}},_exec(){return {meta:{changes:Number(st.run(...a).changes)}}}}}}},async batch(s){sql.exec('BEGIN');try{const o=s.map(x=>x._exec());sql.exec('COMMIT');return o}catch(e){sql.exec('ROLLBACK');throw e}}};
 // Production: EVIDENCE_MODE is not set.
 const env={DB,OWNER_EMAIL:OWNER,EVIDENCE_BINDING_ENABLED:'true',SYNC_SCHEDULER_ENABLED:'true',TEST_DEALS_ENABLED:'true',HIGHLEVEL_API_TOKEN:'read',HIGHLEVEL_LOCATION_ID:'loc',...extra};
 const api=async(path,data,now=1000,user=OWNER)=>{const url=new URL('https://operators.example'+path);const res=await clientsApi(new Request(url,{method:data?'POST':'GET'}),env,user,data,url,now);return {status:res.status,...await res.json()}};
 return {sql,env,api};
}
const base={altType:'location',altId:'loc',currency:'USD'};
function highLevel(amount=449){
 const state={
  invoice:{...base,_id:INV,invoiceNumber:22,contactDetails:{id:CONTACT},liveMode:false,status:'paid',amountPaid:amount,total:amount,amountDue:0,updatedAt:'2026-12-04T00:00:00Z'},
  tx:{...base,_id:TX,contactId:CONTACT,liveMode:false,entityType:'invoice',entityId:INV,entitySource:{type:'invoice',id:INV},status:'succeeded',amount:amount,amountRefunded:0},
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

const bindAi=(api,version,event='ai_paid')=>api('/api/client-evidence-bind',{clientId:DEAL,version,kind:'invoice',invoiceId:INV,transactionId:TX,event,liveMode:false,attested:true});
const mark=(api,updated_at=1)=>api('/api/client-test-deal',{id:DEAL,test_deal:true,updated_at,confirm:true});

test('a paid $449 monthly AI invoice confirms AI payment on a webai deal without touching website payment',async()=>{
 const {sql,env,api}=setup(),hl=highLevel(449);
 try{
  const m=await mark(api);assert.equal((await bindAi(api,m.updated_at)).status,'pending');
  let s=(await api('/api/client-deal-streams?id='+DEAL,null,1001)).streams;
  assert.equal(s.confirmedAiSubscription,false,'binding alone is not payment');assert.equal(s.subscriptionUnverified,true);
  assert.deepEqual(await reconcileDuePayments(env,1002),{checked:1,errors:0});
  s=(await api('/api/client-deal-streams?id='+DEAL,null,1003)).streams;
  assert.equal(s.confirmedAiSubscription,true);assert.equal(s.ai,'subscription_paid');
  assert.notEqual(s.confirmedDeposit,true);assert.notEqual(s.paymentUnverified,true,'an AI invoice is not a website payment discrepancy');
  // Stale after 15 minutes without reconciliation.
  assert.equal((await api('/api/client-deal-streams?id='+DEAL,null,1002+901)).streams.confirmedAiSubscription,false);
 }finally{hl.restore();sql.close()}
});

test('a standalone AI deal accepts only the $499 invoice, website deals cannot bind AI invoices',async()=>{
 const {sql,env,api}=setup(),hl=highLevel(449);
 try{
  sql.prepare("UPDATE clients SET package_type='ai' WHERE id=?").run(DEAL);
  const m=await mark(api);await bindAi(api,m.updated_at);await reconcileDuePayments(env,1002);
  assert.equal((await api('/api/client-deal-streams?id='+DEAL,null,1003)).streams.confirmedAiSubscription,false,'$449 is not the standalone price');
  hl.state.invoice={...hl.state.invoice,amountPaid:499,total:499};hl.state.tx={...hl.state.tx,amount:499};
  sql.exec('DELETE FROM payment_snapshots');
  const c=sql.prepare('SELECT updated_at FROM clients WHERE id=?').get(DEAL);
  assert.equal((await bindAi(api,c.updated_at)).status,'pending');await reconcileDuePayments(env,1700);
  assert.equal((await api('/api/client-deal-streams?id='+DEAL,null,1701)).streams.confirmedAiSubscription,true);
  sql.prepare("UPDATE clients SET package_type='website' WHERE id=?").run(DEAL);sql.exec('DELETE FROM payment_snapshots');
  assert.equal((await bindAi(api,c.updated_at)).status,409);
  // A $499 invoice bound as a website deposit is never confirmed (amount mismatch).
  await bindAi(api,c.updated_at,'deposit_paid');await reconcileDuePayments(env,2400);
  assert.notEqual((await api('/api/client-deal-streams?id='+DEAL,null,2401)).streams?.confirmedDeposit,true);
 }finally{hl.restore();sql.close()}
});
