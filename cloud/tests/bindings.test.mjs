import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {bindEvidence} from '../deal-sync/bindings.mjs';
test('binding is scoped, explicitly attested, unique and initially unconfirmed',async()=>{
 const db=new DatabaseSync(':memory:');db.exec('CREATE TABLE clients(id TEXT,highlevel_id TEXT,package_type TEXT,updated_at INTEGER)');db.exec(readFileSync(new URL('../deal-sync/payment-snapshots.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../deal-sync/document-snapshots.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../deal-sync/binding-audit.sql',import.meta.url),'utf8'));db.prepare('INSERT INTO clients VALUES(?,?,?,?)').run('deal','contact','website',1);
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
