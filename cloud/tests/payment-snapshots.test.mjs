import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {refreshPaymentSnapshot} from '../deal-sync/payment-snapshots.mjs';
function fixture(){
 const sql=new DatabaseSync(':memory:');sql.exec(readFileSync(new URL('../deal-sync/payment-snapshots.sql',import.meta.url),'utf8'));
 sql.prepare("INSERT INTO payment_snapshots(invoice_id,transaction_id,deal_id,contact_id,package_type,event,amount_cents,live_mode) VALUES('inv','tx','deal','c','website','deposit_paid',19675,0)").run();
 const db={prepare(q){const stmt=sql.prepare(q);return {bind(...v){return {async first(){return stmt.get(...v)||null},async run(){return {meta:{changes:Number(stmt.run(...v).changes)}}}}}}}};
 const env={DB:db,HIGHLEVEL_API_TOKEN:'test',HIGHLEVEL_LOCATION_ID:'loc'};
 const invoice={_id:'inv',contactDetails:{id:'c'},altType:'location',altId:'loc',liveMode:false,status:'paid',currency:'USD',amountPaid:196.75,total:196.75,amountDue:0,updatedAt:'2026-12-03T00:00:00Z'};
 const tx={_id:'tx',entityType:'invoice',entityId:'inv',entitySource:{type:'invoice',id:'inv'},contactId:'c',altType:'location',altId:'loc',liveMode:false,status:'succeeded',currency:'USD',amount:196.75,amountRefunded:0};
 return {sql,env,invoice,tx};
}
test('refunds, voids, missing refund details and network failures remove confirmation',async()=>{
 const f=fixture(),original=globalThis.fetch;let invoice=f.invoice,tx=f.tx;globalThis.fetch=async url=>Response.json(String(url).includes('/payments/')?tx:invoice);
 try{
  assert.equal((await refreshPaymentSnapshot(f.env,'inv',false,1)).status,'confirmed');
  tx={...tx,currency:'usd'};assert.equal((await refreshPaymentSnapshot(f.env,'inv',false,1)).status,'confirmed');
  tx={...tx,currency:'eur'};assert.equal((await refreshPaymentSnapshot(f.env,'inv',false,1)).status,'not_confirmed');
  tx={...f.tx,amount:196.754};assert.equal((await refreshPaymentSnapshot(f.env,'inv',false,1)).status,'not_confirmed');
  tx=f.tx;
  tx={...tx,amountRefunded:10};assert.equal((await refreshPaymentSnapshot(f.env,'inv',false,2)).status,'not_confirmed');
  tx={...tx,amountRefunded:0,entityId:'other'};assert.equal((await refreshPaymentSnapshot(f.env,'inv',false,2)).status,'not_confirmed');
  tx={...f.tx,entitySource:{type:'payment_link',id:'inv'}};assert.equal((await refreshPaymentSnapshot(f.env,'inv',false,2)).status,'not_confirmed');
  tx=f.tx;invoice={...invoice,status:'void'};assert.equal((await refreshPaymentSnapshot(f.env,'inv',false,3)).status,'not_confirmed');
  invoice=f.invoice;tx={...tx,amountRefunded:undefined};assert.equal((await refreshPaymentSnapshot(f.env,'inv',false,4)).status,'not_confirmed');
  tx=f.tx;assert.equal((await refreshPaymentSnapshot(f.env,'inv',false,5)).status,'confirmed');
  globalThis.fetch=async()=>{throw Error('offline')};assert.equal((await refreshPaymentSnapshot(f.env,'inv',false,6)).status,'unknown');assert.equal(f.sql.prepare('SELECT status FROM payment_snapshots').get().status,'unknown');
 }finally{globalThis.fetch=original}
});
test('a stale response cannot override a newer refund observation',async()=>{
 const f=fixture(),original=globalThis.fetch;let release;const gate=new Promise(r=>release=r);let slow=true;
 globalThis.fetch=async url=>{const isTx=String(url).includes('/payments/');const body=isTx?{...f.tx}:f.invoice;if(slow){if(isTx)await gate;return Response.json(body)}return Response.json(isTx?{...f.tx,amountRefunded:10}:body)};
 try{const first=refreshPaymentSnapshot(f.env,'inv',false,1);await new Promise(r=>setTimeout(r,10));slow=false;assert.equal((await refreshPaymentSnapshot(f.env,'inv',false,2)).status,'not_confirmed');release();assert.equal((await first).status,'superseded');assert.equal(f.sql.prepare('SELECT status FROM payment_snapshots').get().status,'not_confirmed')}finally{globalThis.fetch=original}
});
import {currentPaymentEvidence} from '../deal-sync/payment-snapshots.mjs';
test('only fresh live confirmed snapshots count toward payment',()=>{
 const scope={dealId:'deal',contactId:'c',packageType:'website',now:1001};
 const row={deal_id:'deal',contact_id:'c',package_type:'website',live_mode:1,status:'confirmed',checked_at:1000,event:'final_paid',amount_cents:59025};
 const deposit={...row,event:'deposit_paid',amount_cents:19675};
 assert.equal(currentPaymentEvidence([row],scope).websitePaid,false);
 assert.equal(currentPaymentEvidence([row],scope).finalPaid,true);
 assert.equal(currentPaymentEvidence([row,deposit],scope).websitePaid,true);
 assert.equal(currentPaymentEvidence([{...row,event:'full_paid',amount_cents:78700}],scope).websitePaid,true);
 assert.equal(currentPaymentEvidence([row,{...deposit,status:'not_confirmed'}],scope).websitePaid,false);
 for(const change of [{deal_id:'another'},{contact_id:'other'},{package_type:'webai'},{amount_cents:1},{live_mode:0},{status:'unknown'},{last_error:'unavailable'},{status:'not_confirmed'},{checked_at:99},{checked_at:1002},{checked_at:null}])assert.equal(currentPaymentEvidence([{...row,...change},deposit],scope).websitePaid,false);
 assert.equal(currentPaymentEvidence([{...row,event:'deposit_paid'}],scope).websitePaid,false);
});
