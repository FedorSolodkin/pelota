import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {bindEvidence} from '../deal-sync/bindings.mjs';
import {evidenceLiveMode} from '../deal-sync/evidence-mode.mjs';
function fixture(packageType,mode){
 const db=new DatabaseSync(':memory:');db.exec('CREATE TABLE clients(id TEXT,highlevel_id TEXT,package_type TEXT,updated_at INTEGER,test_deal INTEGER NOT NULL DEFAULT 0)');
 for(const f of ['payment-snapshots.sql','subscription-snapshots.sql','document-snapshots.sql','binding-audit.sql'])db.exec(readFileSync(new URL('../deal-sync/'+f,import.meta.url),'utf8'));
 db.prepare('INSERT INTO clients(id,highlevel_id,package_type,updated_at) VALUES(?,?,?,?)').run('deal','contact',packageType,1);
 const env={...(mode?{EVIDENCE_MODE:mode}:{}),HIGHLEVEL_API_TOKEN:'t',HIGHLEVEL_LOCATION_ID:'loc',DB:{prepare(sql){const stmt=db.prepare(sql);return {bind(...a){return {async first(){return stmt.get(...a)||null},_exec(){return {meta:{changes:Number(stmt.run(...a).changes)}}}}}}},async batch(s){db.exec('BEGIN');try{const o=s.map(x=>x._exec());db.exec('COMMIT');return o}catch(e){db.exec('ROLLBACK');throw e}}}};
 return {db,env};
}
const common={altId:'loc',altType:'location',contactId:'contact'};
function mockHighLevel(records){const prior=globalThis.fetch;let calls=0;globalThis.fetch=async url=>{calls++;const path=new URL(url).pathname;if(path==='/proposals/document')return Response.json({documents:records.documents||[]});const id=path.split('/').pop();if(!records[id])return new Response('missing',{status:404});return Response.json(records[id])};return {restore(){globalThis.fetch=prior},calls:()=>calls}}
test('evidence mode accepts only live or explicit test and rejects anything else',()=>{
 assert.equal(evidenceLiveMode({}),true);assert.equal(evidenceLiveMode({EVIDENCE_MODE:'live'}),true);assert.equal(evidenceLiveMode({EVIDENCE_MODE:'test'}),false);
 assert.throws(()=>evidenceLiveMode({EVIDENCE_MODE:'Test'}));assert.throws(()=>evidenceLiveMode({EVIDENCE_MODE:'true'}));
});
test('a production deployment refuses test bindings and a test deployment refuses live bindings before any HighLevel request',async()=>{
 for(const [mode,liveMode] of [[undefined,false],['test',true]]){
  const {db,env}=fixture('website',mode),hl=mockHighLevel({});
  try{await assert.rejects(bindEvidence(env,{clientId:'deal',version:1,liveMode,attested:true,kind:'invoice',invoiceId:'inv',transactionId:'tx',event:'deposit_paid'},1,'owner'),/mode/);assert.equal(hl.calls(),0);assert.equal(db.prepare('SELECT count(*) n FROM payment_snapshots').get().n,0)}finally{hl.restore()}
 }
});
test('AI subscription binding requires the same contact, mode and provider subscription on the transaction',async()=>{
 const {db,env}=fixture('webai','test');
 const sub={...common,_id:'sub',subscriptionId:'prov',liveMode:false},tx={...common,_id:'tx',subscriptionId:'prov',liveMode:false};
 const base={clientId:'deal',version:1,liveMode:false,attested:true,kind:'subscription',subscriptionId:'sub',transactionId:'tx'};
 let hl=mockHighLevel({sub,tx:{...tx,subscriptionId:'other'}});
 try{await assert.rejects(bindEvidence(env,base,1,'owner'),/identity/)}finally{hl.restore()}
 hl=mockHighLevel({sub:{...sub,contactId:'someone-else'},tx});
 try{await assert.rejects(bindEvidence(env,base,1,'owner'),/identity/)}finally{hl.restore()}
 hl=mockHighLevel({sub,tx:{...tx,liveMode:true}});
 try{await assert.rejects(bindEvidence(env,base,1,'owner'),/identity/)}finally{hl.restore()}
 assert.equal(db.prepare('SELECT count(*) n FROM subscription_snapshots').get().n,0);
 hl=mockHighLevel({sub,tx});
 try{assert.equal((await bindEvidence(env,base,1,'owner')).status,'pending')}finally{hl.restore()}
 const row=db.prepare('SELECT * FROM subscription_snapshots').get();
 assert.equal(row.status,'unknown');assert.equal(row.amount_cents,44900);assert.equal(row.provider_subscription_id,'prov');
 assert.equal(db.prepare("SELECT kind,purpose FROM evidence_binding_audit").get().kind,'subscription');
});
test('website-only deals cannot bind a subscription and AI-only deals cannot bind website invoices or a CSA',async()=>{
 let {env}=fixture('website','test'),hl=mockHighLevel({});
 try{await assert.rejects(bindEvidence(env,{clientId:'deal',version:1,liveMode:false,attested:true,kind:'subscription',subscriptionId:'sub',transactionId:'tx'},1,'owner'),/no AI subscription/)}finally{hl.restore()}
 ({env}=fixture('ai','test'));hl=mockHighLevel({});
 try{
  await assert.rejects(bindEvidence(env,{clientId:'deal',version:1,liveMode:false,attested:true,kind:'invoice',invoiceId:'inv',transactionId:'tx',event:'deposit_paid'},1,'owner'),/no website invoices/);
  await assert.rejects(bindEvidence(env,{clientId:'deal',version:1,liveMode:false,attested:true,kind:'document',documentId:'doc',documentName:'CSA'},1,'owner'),/kind/);
  assert.equal(hl.calls(),0);
 }finally{hl.restore()}
});
test('AI authorization documents bind as their own kind for AI packages',async()=>{
 const {db,env}=fixture('ai','test');
 const hl=mockHighLevel({documents:[{_id:'auth',name:'AI Authorization',locationId:'loc',deleted:false,links:[{entityName:'contacts',referenceId:'link',recipientId:'contact',documentId:'auth',recipientCategory:'recipient',deleted:false}]}]});
 try{assert.equal((await bindEvidence(env,{clientId:'deal',version:1,liveMode:false,attested:true,kind:'document',documentKind:'ai_authorization',documentId:'auth',documentName:'AI Authorization'},1,'owner')).status,'pending')}finally{hl.restore()}
 assert.equal(db.prepare('SELECT kind FROM document_snapshots').get().kind,'ai_authorization');
});
test('subscription audit migration preserves rows and accepts subscription bindings',()=>{
 const db=new DatabaseSync(':memory:');
 db.exec(readFileSync(new URL('../deal-sync/binding-audit.sql',import.meta.url),'utf8').replace("'document','invoice','subscription'","'document','invoice'"));
 db.prepare("INSERT INTO evidence_binding_audit VALUES('a','owner',1,'d','c','website','invoice','inv','tx','deposit_paid',0)").run();
 assert.throws(()=>db.prepare("INSERT INTO evidence_binding_audit VALUES('b','owner',1,'d','c','ai','subscription','sub','tx','ai_subscription',0)").run());
 db.exec(readFileSync(new URL('../deal-sync/binding-audit-subscription-migration.sql',import.meta.url),'utf8'));
 db.prepare("INSERT INTO evidence_binding_audit VALUES('b','owner',1,'d','c','ai','subscription','sub','tx','ai_subscription',0)").run();
 assert.equal(db.prepare('SELECT count(*) n FROM evidence_binding_audit').get().n,2);
 assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
});
