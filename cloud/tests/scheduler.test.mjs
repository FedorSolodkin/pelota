import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {reconcileDuePayments} from '../deal-sync/scheduler.mjs';
import worker from '../worker.mjs';
function fixture(){const sql=new DatabaseSync(':memory:');sql.exec(readFileSync(new URL('../deal-sync/payment-snapshots.sql',import.meta.url),'utf8'));sql.exec(readFileSync(new URL('../deal-sync/subscription-snapshots.sql',import.meta.url),'utf8'));sql.exec(readFileSync(new URL('../deal-sync/document-snapshots.sql',import.meta.url),'utf8'));const db={prepare(q){const stmt=sql.prepare(q);return {bind(...v){return {async first(){return stmt.get(...v)||null},async run(){return {meta:{changes:Number(stmt.run(...v).changes)}}}}}}}};return {sql,env:{DB:db}}}
test('scheduled handler remains disabled until configured and runs the bounded reconciler when enabled',async()=>{
 const {env}=fixture();let pending;const ctx={waitUntil(p){pending=p}};
 await worker.scheduled({scheduledTime:1000000},env,ctx);assert.equal(pending,undefined);
 await worker.scheduled({scheduledTime:1000000},{...env,SYNC_SCHEDULER_ENABLED:'true'},ctx);
 assert.deepEqual(await pending,{checked:0,errors:0});
});
test('scheduler bounds work, excludes tests, and delays retries on failure',async()=>{
 const {sql,env}=fixture();const insert=sql.prepare("INSERT INTO payment_snapshots(invoice_id,transaction_id,deal_id,contact_id,package_type,event,amount_cents,live_mode) VALUES(?,?,?,?,?,?,?,?)");
 for(let i=0;i<3;i++)insert.run('inv'+i,'tx'+i,'d'+i,'c','website','deposit_paid',19675,i===2?0:1);
 let calls=[];const refresh=async(_env,id)=>{calls.push(id);if(id==='inv0')throw Error('offline');return {status:'confirmed'}};
 assert.deepEqual(await reconcileDuePayments(env,1000,{limit:1,refresh}),{checked:1,errors:1});
 assert.deepEqual(await reconcileDuePayments(env,1000,{limit:4,refresh}),{checked:1,errors:0});
 assert.deepEqual(calls,['inv0','inv1']);assert.equal(sql.prepare("SELECT next_check_at FROM payment_snapshots WHERE invoice_id='inv0'").get().next_check_at,1600);
 assert.equal(sql.prepare("SELECT last_error FROM payment_snapshots WHERE invoice_id='inv0'").get().last_error,'unavailable');
 assert.equal(sql.prepare("SELECT next_check_at FROM payment_snapshots WHERE invoice_id='inv2'").get().next_check_at,0);
});
test('scheduler handles AI independently of website',async()=>{
 const {sql,env}=fixture();sql.prepare("INSERT INTO subscription_snapshots(subscription_id,provider_subscription_id,transaction_id,deal_id,contact_id,package_type,amount_cents,live_mode) VALUES('sub','provider','tx','d','c','ai',49900,1)").run();let calls=0;
 const result=await reconcileDuePayments(env,1000,{refreshSubscription:async()=>{calls++;return {status:'confirmed'}}});assert.equal(result.checked,1);assert.equal(calls,1);assert.equal(sql.prepare('SELECT next_check_at FROM subscription_snapshots').get().next_check_at,1600);
});
test('scheduler handles live documents and excludes test documents',async()=>{
 const {sql,env}=fixture();const insert=sql.prepare("INSERT INTO document_snapshots(document_id,document_name,kind,deal_id,contact_id,package_type,live_mode) VALUES(?,?,?,?,?,?,?)");
 insert.run('test-doc','CSA','csa','test-deal','c','website',0);insert.run('live-doc','CSA','csa','live-deal','c','website',1);let calls=[];
 const result=await reconcileDuePayments(env,1000,{refreshDocument:async(_env,id,mode)=>{calls.push([id,mode]);return {status:'confirmed'}}});
 assert.equal(result.checked,1);assert.deepEqual(calls,[['live-doc',true]]);assert.equal(sql.prepare("SELECT next_check_at FROM document_snapshots WHERE document_id='test-doc'").get().next_check_at,0);
});
test('parallel scheduler runs do not claim the same unexpired lease',async()=>{
 const {sql,env}=fixture();sql.prepare("INSERT INTO payment_snapshots(invoice_id,transaction_id,deal_id,contact_id,package_type,event,amount_cents,live_mode) VALUES('inv','tx','d','c','website','deposit_paid',19675,1)").run();let release,calls=0;const gate=new Promise(r=>release=r);const refresh=async()=>{calls++;await gate;return {status:'confirmed'}};
 const first=reconcileDuePayments(env,1000,{refresh});await new Promise(r=>setTimeout(r,10));const second=await reconcileDuePayments(env,1000,{refresh});release();await first;assert.equal(second.checked,0);assert.equal(calls,1);
});
