import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {analyticsApi} from '../analytics.mjs';

const files=['deliverables.sql','deal-sync/payment-snapshots.sql','deal-sync/subscription-snapshots.sql','deal-sync/binding-audit.sql'];
const DAY=86400,START=10*DAY,END=11*DAY;
function setup(extraEnv={}){
 const sql=new DatabaseSync(':memory:');
 sql.exec("CREATE TABLE calls(operator TEXT,result TEXT,created_at INTEGER); CREATE TABLE client_events(actor TEXT,client_id TEXT,kind TEXT,body TEXT,created_at INTEGER); CREATE TABLE clients(id TEXT PRIMARY KEY,test_deal INTEGER NOT NULL DEFAULT 0,highlevel_id TEXT NOT NULL DEFAULT '',package_type TEXT NOT NULL DEFAULT '')");
 for(const f of files)sql.exec(readFileSync(new URL('../'+f,import.meta.url),'utf8'));
 const env={OWNER_EMAIL:'owner@example.invalid',...extraEnv,DB:{prepare(q){const stmt=sql.prepare(q);return {bind(...a){return {async all(){return {results:stmt.all(...a)}},async first(){return stmt.get(...a)}}}}}}};
 return {sql,env};
}
const card=(sql,id,operator,{pkg='website',contact='c-'+id,test=0,created=START-5*DAY}={})=>{sql.prepare('INSERT INTO clients VALUES(?,?,?,?)').run(id,test,contact,pkg);sql.prepare("INSERT INTO client_events VALUES(?,?,'status','interested',?)").run(operator,id,created)};
const event=(sql,id,actor,body,at)=>sql.prepare("INSERT INTO client_events VALUES(?,?,'status',?,?)").run(actor,id,body,at);
function invoice(sql,id,deal,{event:ev='deposit_paid',amount=19675,status='confirmed',checked,boundAt=START+100,lastError=null,live=1,contact='c-'+deal,pkg='website'}){
 sql.prepare('INSERT INTO payment_snapshots(invoice_id,transaction_id,deal_id,contact_id,package_type,event,amount_cents,live_mode,status,checked_at,last_error) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(id,'tx-'+id,deal,contact,pkg,ev,amount,live,status,checked??null,lastError);
 if(boundAt!==null)sql.prepare("INSERT INTO evidence_binding_audit(id,actor,created_at,deal_id,contact_id,package_type,kind,record_id,related_id,purpose,live_mode) VALUES(?,?,?,?,?,?,'invoice',?,?,?,?)").run('a-'+id,'owner',boundAt,deal,contact,pkg,id,'tx-'+id,ev,live);
}
async function analytics(env,now){
 const original=Date.now;Date.now=()=>now*1000;
 try{const url=new URL(`https://crm.example/api/analytics?start=${START}&end=${END}`);return await (await analyticsApi(new Request(url),env,'owner@example.invalid',url)).json()}finally{Date.now=original}
}
const row=(r,op)=>r.operators.find(x=>x.operator===op);

test('deal metrics are attributed to the card creator and count only confirmed, fresh, bound payments',async()=>{
 const {sql,env}=setup(),now=END+10;
 card(sql,'d1','anna@example.invalid');card(sql,'d2','anna@example.invalid');card(sql,'d3','boris@example.invalid');
 // Demo link added in the period; another one outside it.
 sql.prepare("INSERT INTO client_deliverables VALUES('d1','demo','https://demo.example/1','owner',?,1),('d2','demo','https://demo.example/2','owner',?,1)").run(START+50,START-DAY);
 // Stage changes by anyone count for the card's creator.
 event(sql,'d1','owner@example.invalid','demo_done',START+60);event(sql,'d1','anna@example.invalid','agreed',START+70);event(sql,'d3','boris@example.invalid','agreed',START-DAY);
 // d1: deposit confirmed now; final also confirmed -> 2 payments, 1 sale.
 invoice(sql,'i1','d1',{checked:now-60});invoice(sql,'i2','d1',{event:'final_paid',amount:59025,checked:now-60,boundAt:START+200});
 // d2: confirmed but last checked 20 minutes ago -> stale, pending only.
 invoice(sql,'i3','d2',{checked:now-1200});
 // d3: wrong amount for the package -> never counted.
 invoice(sql,'i4','d3',{amount:10000,checked:now-60});
 const r=await analytics(env,now),a=row(r,'anna@example.invalid'),b=row(r,'boris@example.invalid');
 assert.equal(r.mode,'live');
 assert.deepEqual({demos_ready:a.demos_ready,demos_done:a.demos_done,deals:a.deals,sales:a.sales,payments:a.payments,revenue_cents:a.revenue_cents,payments_pending:a.payments_pending},{demos_ready:1,demos_done:1,deals:1,sales:1,payments:2,revenue_cents:19675+59025,payments_pending:1});
 assert.deepEqual({deals:b.deals,sales:b.sales,payments:b.payments,revenue_cents:b.revenue_cents,payments_pending:b.payments_pending},{deals:0,sales:0,payments:0,revenue_cents:0,payments_pending:1});
 assert.equal(r.totals.revenue_cents,78700);assert.equal(r.totals.sales,1);assert.equal(r.revenue_cents,78700);
 assert.equal(a.commission_cents,null);assert.equal(r.commissions_cents,null);assert.equal(r.commission_rate_bps,null);
 sql.close();
});

test('a sale counts once, in the period of the first confirmed payment',async()=>{
 const {sql,env}=setup(),now=END+10;card(sql,'d1','anna@example.invalid');
 invoice(sql,'i1','d1',{checked:now-60,boundAt:START-3*DAY});
 invoice(sql,'i2','d1',{event:'final_paid',amount:59025,checked:now-60,boundAt:START+100});
 const a=row(await analytics(env,now),'anna@example.invalid');
 assert.equal(a.sales,0);assert.equal(a.payments,1);assert.equal(a.revenue_cents,59025);
 sql.close();
});

test('errors, unconfirmed status, rebinding, test mode records and test deals are never counted',async()=>{
 const {sql,env}=setup(),now=END+10;
 card(sql,'d1','anna@example.invalid');card(sql,'d2','anna@example.invalid');card(sql,'d3','anna@example.invalid',{contact:'new-contact'});card(sql,'t1','anna@example.invalid',{test:1});card(sql,'d4','anna@example.invalid');
 invoice(sql,'i1','d1',{checked:now-60,lastError:'evidence_mismatch'});
 invoice(sql,'i2','d2',{checked:now-60,status:'unknown'});
 invoice(sql,'i3','d3',{checked:now-60,contact:'old-contact'}); // card now bound to another contact
 invoice(sql,'i4','t1',{checked:now-60});
 invoice(sql,'i5','d4',{checked:now-60,live:0});
 invoice(sql,'i6','d4',{event:'final_paid',amount:59025,checked:now-60,boundAt:null}); // no binding audit -> undated
 const a=row(await analytics(env,now),'anna@example.invalid');
 assert.equal(a.payments,0);assert.equal(a.revenue_cents,0);assert.equal(a.sales,0);assert.equal(a.payments_pending,2);
 sql.close();
});

test('the sandbox deployment reports test-mode payments only, labelled as test',async()=>{
 const {sql,env}=setup({EVIDENCE_MODE:'test'}),now=END+10;card(sql,'d1','anna@example.invalid');card(sql,'d2','anna@example.invalid');
 invoice(sql,'i1','d1',{checked:now-60,live:0});invoice(sql,'i2','d2',{checked:now-60,live:1});
 const r=await analytics(env,now);assert.equal(r.mode,'test');assert.equal(row(r,'anna@example.invalid').payments,1);
 sql.close();
});

test('commission is a configured share of confirmed revenue and is null without a valid rate',async()=>{
 for(const [rate,expected] of [['1000',1968],['abc',null],['10001',null]]){
  const {sql,env}=setup({COMMISSION_RATE_BPS:rate}),now=END+10;card(sql,'d1','anna@example.invalid');invoice(sql,'i1','d1',{checked:now-60});
  const r=await analytics(env,now);assert.equal(row(r,'anna@example.invalid').commission_cents,expected);assert.equal(r.commissions_cents,expected);
  sql.close();
 }
});

test('AI subscription payments count with the subscription amount for the package',async()=>{
 const {sql,env}=setup(),now=END+10;card(sql,'d1','anna@example.invalid',{pkg:'ai'});
 sql.prepare("INSERT INTO subscription_snapshots(subscription_id,provider_subscription_id,transaction_id,deal_id,contact_id,package_type,amount_cents,live_mode,status,checked_at) VALUES('s1','p1','t1','d1','c-d1','ai',49900,1,'confirmed',?)").run(now-60);
 sql.prepare("INSERT INTO evidence_binding_audit(id,actor,created_at,deal_id,contact_id,package_type,kind,record_id,related_id,purpose,live_mode) VALUES('a1','owner',?,'d1','c-d1','ai','subscription','s1','t1','ai_subscription',1)").run(START+10);
 const a=row(await analytics(env,now),'anna@example.invalid');assert.equal(a.payments,1);assert.equal(a.revenue_cents,49900);assert.equal(a.sales,1);
 sql.close();
});
