import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {bindEvidence} from '../deal-sync/bindings.mjs';
test('binding is scoped, explicitly attested, unique and initially unconfirmed',async()=>{
 const db=new DatabaseSync(':memory:');db.exec('CREATE TABLE clients(id TEXT,highlevel_id TEXT,package_type TEXT,updated_at INTEGER,test_deal INTEGER NOT NULL DEFAULT 0)');db.exec(readFileSync(new URL('../deal-sync/payment-snapshots.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../deal-sync/document-snapshots.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../deal-sync/binding-audit.sql',import.meta.url),'utf8'));db.prepare('INSERT INTO clients(id,highlevel_id,package_type,updated_at) VALUES(?,?,?,?)').run('deal','contact','website',1);
 const env={EVIDENCE_MODE:'test',HIGHLEVEL_API_TOKEN:'test',HIGHLEVEL_LOCATION_ID:'loc',DB:{prepare(sql){const stmt=db.prepare(sql);return {bind(...args){return {async first(){return stmt.get(...args)||null},async run(){return {meta:{changes:Number(stmt.run(...args).changes)}}},_exec(){return {meta:{changes:Number(stmt.run(...args).changes)}}}}}}},async batch(stmts){db.exec('BEGIN');try{const out=stmts.map(s=>s._exec());db.exec('COMMIT');return out}catch(e){db.exec('ROLLBACK');throw e}}}};
 const prior=globalThis.fetch;globalThis.fetch=async url=>{let path=new URL(url).pathname;if(path==='/invoices/inv')return Response.json({_id:'inv',altId:'loc',altType:'location',contactDetails:{id:'contact'},liveMode:false});if(path==='/payments/transactions/tx')return Response.json({_id:'tx',altId:'loc',altType:'location',contactId:'contact',entityType:'invoice',entityId:'inv',liveMode:false});if(path==='/proposals/document')return Response.json({documents:[{_id:'doc',name:'Contract',locationId:'loc',deleted:false,links:[{entityName:'contacts',referenceId:'link',recipientId:'contact',documentId:'doc',recipientCategory:'recipient',deleted:false}]}]});throw Error('unexpected')};
 try{
 const base={clientId:'deal',version:1,liveMode:false,attested:true};
 await assert.rejects(bindEvidence(env,{...base,attested:false,kind:'invoice',invoiceId:'inv',transactionId:'tx',event:'deposit_paid'},1,'owner@example.invalid'));
 const fetchFixture=globalThis.fetch;let changed=false;globalThis.fetch=async(...args)=>{if(!changed){changed=true;db.prepare('UPDATE clients SET updated_at=2').run()}return fetchFixture(...args)};
 await assert.rejects(bindEvidence(env,{...base,kind:'invoice',invoiceId:'inv',transactionId:'tx',event:'deposit_paid'},1,'owner@example.invalid'));
 assert.equal(db.prepare('SELECT count(*) n FROM payment_snapshots').get().n,0);assert.equal(db.prepare('SELECT count(*) n FROM evidence_binding_audit').get().n,0);
 db.prepare('UPDATE clients SET updated_at=1').run();globalThis.fetch=fetchFixture;
 db.exec("CREATE TRIGGER reject_audit BEFORE INSERT ON evidence_binding_audit BEGIN SELECT RAISE(ABORT,'audit unavailable'); END");
 await assert.rejects(bindEvidence(env,{...base,kind:'invoice',invoiceId:'inv',transactionId:'tx',event:'deposit_paid'},1,'owner@example.invalid'));
 assert.equal(db.prepare('SELECT count(*) n FROM payment_snapshots').get().n,0);assert.equal(db.prepare('SELECT count(*) n FROM evidence_binding_audit').get().n,0);
 db.exec('DROP TRIGGER reject_audit');
 assert.equal((await bindEvidence(env,{...base,kind:'invoice',invoiceId:'inv',transactionId:'tx',event:'deposit_paid'},1,'owner@example.invalid')).status,'pending');
 assert.equal(db.prepare('SELECT status FROM payment_snapshots').get().status,'unknown');assert.equal(db.prepare('SELECT actor FROM evidence_binding_audit').get().actor,'owner@example.invalid');
 await assert.rejects(bindEvidence(env,{...base,kind:'invoice',invoiceId:'inv',transactionId:'tx',event:'deposit_paid'},1,'owner@example.invalid'));
 assert.equal(db.prepare('SELECT count(*) n FROM evidence_binding_audit').get().n,1);
 assert.equal((await bindEvidence(env,{...base,kind:'document',documentId:'doc',documentName:'Contract'},1,'owner@example.invalid')).status,'pending');
 await assert.rejects(bindEvidence(env,{...base,liveMode:true,kind:'document',documentId:'doc2',documentName:'Contract'},1,'owner@example.invalid'));
 db.prepare('UPDATE clients SET updated_at=2').run();await assert.rejects(bindEvidence(env,{...base,kind:'document',documentId:'doc',documentName:'Contract'},1,'owner@example.invalid'));
 }finally{globalThis.fetch=prior;db.close()}
});
test('a record reset by a package or contact change can be bound again; other existing bindings stay rejected',async()=>{
 const db=new DatabaseSync(':memory:');db.exec('CREATE TABLE clients(id TEXT,highlevel_id TEXT,package_type TEXT,updated_at INTEGER,test_deal INTEGER NOT NULL DEFAULT 0)');for(const f of ['payment-snapshots.sql','document-snapshots.sql','subscription-snapshots.sql','binding-audit.sql'])db.exec(readFileSync(new URL('../deal-sync/'+f,import.meta.url),'utf8'));db.prepare('INSERT INTO clients(id,highlevel_id,package_type,updated_at) VALUES(?,?,?,?)').run('deal','contact','webai',2);
 const env={HIGHLEVEL_API_TOKEN:'t',HIGHLEVEL_LOCATION_ID:'loc',DB:{prepare(sql){const stmt=db.prepare(sql);return {bind(...args){return {async first(){return stmt.get(...args)||null},async run(){return {meta:{changes:Number(stmt.run(...args).changes)}}},_exec(){return {meta:{changes:Number(stmt.run(...args).changes)}}}}}}},async batch(stmts){db.exec('BEGIN');try{const out=stmts.map(s=>s._exec());db.exec('COMMIT');return out}catch(e){db.exec('ROLLBACK');throw e}}}};
 const prior=globalThis.fetch;globalThis.fetch=async url=>{let path=new URL(url).pathname;if(path==='/invoices/inv')return Response.json({_id:'inv',altId:'loc',altType:'location',contactDetails:{id:'contact'},liveMode:true});if(path==='/payments/transactions/tx')return Response.json({_id:'tx',altId:'loc',altType:'location',contactId:'contact',entityType:'invoice',entityId:'inv',liveMode:true});throw Error('unexpected')};
 try{
  const base={clientId:'deal',version:2,liveMode:true,attested:true,kind:'invoice',invoiceId:'inv',transactionId:'tx',event:'deposit_paid'};
  db.prepare("INSERT INTO payment_snapshots(invoice_id,transaction_id,deal_id,contact_id,package_type,event,amount_cents,live_mode,revision,status,next_check_at,last_error) VALUES('inv','tx','other','contact','website','deposit_paid',19675,1,1,'unknown',9007199254740991,'binding_changed')").run();
  await assert.rejects(bindEvidence(env,base,10,'owner@example.invalid'),'a reset record of another deal is never taken over');
  db.prepare("UPDATE payment_snapshots SET deal_id='deal'").run();
  assert.equal((await bindEvidence(env,base,10,'owner@example.invalid')).status,'pending');
  const row=db.prepare('SELECT package_type,amount_cents,revision,status,next_check_at,last_error FROM payment_snapshots').get();
  assert.deepEqual({...row},{package_type:'webai',amount_cents:24925,revision:2,status:'unknown',next_check_at:0,last_error:null});
  assert.equal(db.prepare('SELECT count(*) n FROM evidence_binding_audit').get().n,1);
  await assert.rejects(bindEvidence(env,base,11,'owner@example.invalid'),'an active binding cannot be bound twice');
  assert.equal(db.prepare('SELECT count(*) n FROM evidence_binding_audit').get().n,1);
 }finally{globalThis.fetch=prior;db.close()}
});
