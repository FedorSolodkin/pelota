import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {receiveInvoiceWebhook} from '../deal-sync/invoice-webhook.mjs';
import {reconcileDuePayments} from '../deal-sync/scheduler.mjs';

test('signed invoice notification only invalidates a bound live snapshot once',async()=>{
 const sql=new DatabaseSync(':memory:');
 for(const name of ['payment-snapshots.sql','invoice-webhook.sql'])sql.exec(readFileSync(new URL('../deal-sync/'+name,import.meta.url),'utf8'));
 sql.prepare("INSERT INTO payment_snapshots(invoice_id,transaction_id,deal_id,contact_id,package_type,event,amount_cents,live_mode,status,checked_at,next_check_at) VALUES('inv','tx','deal','contact','website','deposit_paid',100,1,'confirmed',10,500)").run();
 const db={prepare(q){const stmt=sql.prepare(q);return {bind(...v){return {async first(){return stmt.get(...v)||null},async run(){return {meta:{changes:Number(stmt.run(...v).changes)}}}}}}}};
 const env={DB:db,HIGHLEVEL_LOCATION_ID:'loc',HIGHLEVEL_APP_ID:'app'};
 const p={type:'InvoicePaid',appId:'app',locationId:'loc',altId:'loc',altType:'location',liveMode:true,_id:'inv',webhookId:'evt'};
 const req=(body=p)=>new Request('https://test.invalid/',{method:'POST',body:JSON.stringify(body)});
 assert.equal((await receiveInvoiceWebhook(req(),env,{verify:async()=>false})).status,401);
 assert.equal((await receiveInvoiceWebhook(req({...p,altId:'other'}),env,{verify:async()=>true})).status,403);
 assert.equal((await receiveInvoiceWebhook(req({...p,liveMode:false}),env,{verify:async()=>true})).status,403);
 assert.equal((await receiveInvoiceWebhook(req(),env,{verify:async()=>true,now:()=>100})).status,202);
 const row=sql.prepare('SELECT status,checked_at,next_check_at,revision FROM payment_snapshots').get();
 assert.deepEqual({...row},{status:'unknown',checked_at:null,next_check_at:0,revision:1});
 assert.equal((await receiveInvoiceWebhook(req(),env,{verify:async()=>true,now:()=>101})).status,202);
 assert.equal(sql.prepare('SELECT revision FROM payment_snapshots').get().revision,1);
 assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM invoice_webhook_notifications').get().n,1);
 assert.equal((await receiveInvoiceWebhook(req({...p,_id:'another'}),env,{verify:async()=>true})).status,409);
});

test('notification triggers reconciliation and a failed lookup cannot preserve payment proof',async()=>{
 const sql=new DatabaseSync(':memory:');
 for(const name of ['payment-snapshots.sql','subscription-snapshots.sql','document-snapshots.sql','invoice-webhook.sql'])sql.exec(readFileSync(new URL('../deal-sync/'+name,import.meta.url),'utf8'));
 sql.prepare("INSERT INTO payment_snapshots(invoice_id,transaction_id,deal_id,contact_id,package_type,event,amount_cents,live_mode,status,checked_at,next_check_at) VALUES('inv','tx','deal','c','website','deposit_paid',19675,1,'confirmed',10,500)").run();
 const db={prepare(q){const stmt=sql.prepare(q);return {bind(...v){return {async first(){return stmt.get(...v)||null},async run(){return {meta:{changes:Number(stmt.run(...v).changes)}}}}}}}};
 const env={DB:db,HIGHLEVEL_LOCATION_ID:'loc',HIGHLEVEL_APP_ID:'app',HIGHLEVEL_API_TOKEN:'test'};
 const payload={type:'InvoicePaid',appId:'app',locationId:'loc',altId:'loc',altType:'location',liveMode:true,_id:'inv',webhookId:'evt'};
 assert.equal((await receiveInvoiceWebhook(new Request('https://test.invalid/',{method:'POST',body:JSON.stringify(payload)}),env,{verify:async()=>true,now:()=>100})).status,202);
 const original=globalThis.fetch;globalThis.fetch=async()=>{throw Error('offline')};
 try{assert.deepEqual(await reconcileDuePayments(env,100,{limit:1}),{checked:1,errors:1});const row=sql.prepare('SELECT status,checked_at,last_error,next_check_at FROM payment_snapshots').get();assert.deepEqual({...row},{status:'unknown',checked_at:100,last_error:'unavailable',next_check_at:700})}finally{globalThis.fetch=original}
});
