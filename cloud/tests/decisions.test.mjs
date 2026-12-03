import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {decisionsApi} from '../deal-sync/decisions.mjs';
function fixture(){
 const sql=new DatabaseSync(':memory:');for(const file of ['schema.sql','clients-schema.sql','deal-sync/decisions-schema.sql','deal-sync/schema.sql'])sql.exec(readFileSync(new URL('../'+file,import.meta.url),'utf8'));
 const db={prepare(q){const stmt=sql.prepare(q);return {bind(...args){return {async first(){return stmt.get(...args)||null},async run(){return {meta:{changes:Number(stmt.run(...args).changes)}}},_exec(){return {meta:{changes:Number(stmt.run(...args).changes)}}}}}}},async batch(stmts){sql.exec('BEGIN');try{const result=stmts.map(s=>s._exec());sql.exec('COMMIT');return result}catch(e){sql.exec('ROLLBACK');throw e}}};
 const id='00000000-0000-4000-8000-000000000001';sql.prepare("INSERT INTO clients(id,company,highlevel_id,package_type,owner,reserved_until,created_at,updated_at) VALUES(?,'Test','abc','webai','manager',2000,1,1)").run(id);
 const env={DB:db,HIGHLEVEL_API_TOKEN:'read',HIGHLEVEL_WRITE_TOKEN:'write',HIGHLEVEL_LOCATION_ID:'loc',GHL_DECISIONS_ENABLED:'true',GHL_DECISIONS_ALLOWED:'website_agreed,webai_agreed,website_approved,ai_continue,ai_decline,ai_off_confirmed'};
 const req=async(path,data,now=1000,user='manager')=>{let u=new URL('https://example.test/api/client-decision-'+path);let res=await decisionsApi(new Request(u,{method:'POST'}),env,user,{id,...data},u,now);return {status:res.status,...await res.json()}};
 return {sql,env,req,id};
}
const contact=()=>({id:'abc',locationId:'loc',firstName:'Test',lastName:'Person',email:'sales@example.com',tags:[],dnd:false});
test('decision writes remain disabled unless explicitly enabled',async()=>{
 const {req,env,sql}=fixture();delete env.GHL_DECISIONS_ENABLED;
 assert.equal((await req('preview',{action:'webai_agreed'})).status,503);
 assert.equal(sql.prepare('SELECT count(*) n FROM deal_decisions').get().n,0);
});
test('decision requires explicit confirmation, rechecks contact and sends once',async()=>{
 const {req,sql}=fixture(), original=globalThis.fetch;let posts=0, c=contact();
 globalThis.fetch=async(url,opt)=>{if(opt.method==='POST'){posts++;return Response.json({tags:['peloni-deal-webai-agreed'],tagsAdded:['peloni-deal-webai-agreed']},{status:201})}return Response.json({contact:c})};
 try{let preview=await req('preview',{action:'webai_agreed'});assert.equal(preview.status,200);assert.equal(posts,0);assert.equal(preview.preview.recipient,c.email);
 let result=await req('confirm',{decision_id:preview.decision_id});assert.equal(result.status,200);assert.equal(posts,1);assert.equal(sql.prepare('SELECT status FROM deal_decisions').get().status,'done');
 assert.deepEqual({...sql.prepare('SELECT deal_id,contact_id,event FROM deal_sync_events').get()},{deal_id:'00000000-0000-4000-8000-000000000001',contact_id:'abc',event:'website_agreed'});
 assert.equal((await req('confirm',{decision_id:preview.decision_id})).status,409);assert.equal((await req('preview',{action:'webai_agreed'})).status,409);assert.equal(posts,1);
 }finally{globalThis.fetch=original}
});
test('changed email, location, DND and ownership prevent sending',async()=>{
 const {req}=fixture(), original=globalThis.fetch;let posts=0,c=contact();globalThis.fetch=async(url,opt)=>{if(opt.method==='POST')posts++;return Response.json({contact:c})};
 try{assert.equal((await req('preview',{action:'webai_agreed'},1000,'other')).status,409);let p=await req('preview',{action:'webai_agreed'});c={...c,email:'other@example.com'};assert.equal((await req('confirm',{decision_id:p.decision_id})).status,409);c={...c,locationId:'other'};assert.equal((await req('confirm',{decision_id:p.decision_id})).status,400);c={...c,locationId:'loc',dnd:true};assert.equal((await req('confirm',{decision_id:p.decision_id})).status,400);assert.equal(posts,0)}finally{globalThis.fetch=original}
});
test('ambiguous writes block further actions even when the response is lost',async()=>{
 const {req,sql}=fixture(),original=globalThis.fetch;let posts=0;globalThis.fetch=async(url,opt)=>{if(opt.method==='POST'){posts++;throw Error('timeout')}return Response.json({contact:contact()})};
 try{let p=await req('preview',{action:'webai_agreed'});assert.equal((await req('confirm',{decision_id:p.decision_id})).status,502);assert.equal(sql.prepare('SELECT status FROM deal_decisions').get().status,'uncertain');assert.equal((await req('preview',{action:'ai_continue'})).status,409);assert.equal((await req('confirm',{decision_id:p.decision_id})).status,409);assert.equal(posts,1)}finally{globalThis.fetch=original}
});
test('expired previews can be replaced without sending',async()=>{
 const {req}=fixture(),original=globalThis.fetch;globalThis.fetch=async()=>Response.json({contact:contact()});
 try{const p=await req('preview',{action:'webai_agreed'});assert.equal((await req('confirm',{decision_id:p.decision_id},1300)).status,409);assert.equal((await req('preview',{action:'ai_continue'},1300)).status,200)}finally{globalThis.fetch=original}
});
test('concurrent confirmations claim the same decision only once',async()=>{
 const {req,sql}=fixture(),original=globalThis.fetch;let posts=0,release;
 const gate=new Promise(resolve=>{release=resolve});
 globalThis.fetch=async(url,opt)=>{if(opt.method==='POST'){posts++;await gate;return Response.json({tags:['peloni-deal-webai-agreed'],tagsAdded:['peloni-deal-webai-agreed']},{status:201})}return Response.json({contact:contact()})};
 try{const p=await req('preview',{action:'webai_agreed'});const first=req('confirm',{decision_id:p.decision_id});const second=req('confirm',{decision_id:p.decision_id});await new Promise(resolve=>setTimeout(resolve,10));release();const responses=await Promise.all([first,second]);assert.deepEqual(responses.map(x=>x.status).sort(),[200,409]);assert.equal(posts,1);assert.equal(sql.prepare('SELECT status FROM deal_decisions').get().status,'done')}finally{globalThis.fetch=original}
});
test('manager can cancel a preview and choose another decision',async()=>{
 const {req}=fixture(),original=globalThis.fetch;globalThis.fetch=async()=>Response.json({contact:contact()});
 try{const p=await req('preview',{action:'webai_agreed'});assert.equal((await req('cancel',{decision_id:p.decision_id})).status,200);assert.equal((await req('confirm',{decision_id:p.decision_id})).status,409);assert.equal((await req('preview',{action:'ai_continue'})).status,200)}finally{globalThis.fetch=original}
});
test('a journal failure after an upstream write blocks retry and preserves uncertainty',async()=>{
 const {req,sql,id}=fixture(),original=globalThis.fetch;let posts=0;globalThis.fetch=async(_url,opt)=>{if(opt.method==='POST'){posts++;return Response.json({tags:['peloni-deal-webai-agreed'],tagsAdded:['peloni-deal-webai-agreed']},{status:201})}return Response.json({contact:contact()})};
 try{
  const preview=await req('preview',{action:'webai_agreed'});
  sql.prepare("INSERT INTO deal_sync_events(source,event_id,deal_id,contact_id,event,occurred_at,payload_hash,received_at) VALUES('crm_decision',?,?,?,?,?,?,?)").run(preview.decision_id,id,'abc','website_agreed','2026-12-03T00:00:00.000Z','collision',1);
  const result=await req('confirm',{decision_id:preview.decision_id});assert.equal(result.status,502);assert.equal(sql.prepare('SELECT status FROM deal_decisions').get().status,'sending');
  assert.equal((await req('confirm',{decision_id:preview.decision_id})).status,409);assert.equal(posts,1);
 }finally{globalThis.fetch=original}
});

test('a tag added concurrently or a response without attribution is not recorded as our decision',async()=>{
 for(const body of [{tags:['peloni-deal-webai-agreed'],tagsAdded:[]},{tags:['peloni-deal-webai-agreed']},{tags:[],tagsAdded:['peloni-deal-webai-agreed']}]){
  const {req,sql}=fixture(),original=globalThis.fetch;let posts=0;
  globalThis.fetch=async(_url,opt)=>{if(opt.method==='POST'){posts++;return Response.json(body,{status:201})}return Response.json({contact:contact()})};
  try{const p=await req('preview',{action:'webai_agreed'});assert.equal((await req('confirm',{decision_id:p.decision_id})).status,502);assert.equal(sql.prepare('SELECT status FROM deal_decisions').get().status,'uncertain');assert.equal(sql.prepare('SELECT count(*) n FROM deal_sync_events').get().n,0);assert.equal((await req('preview',{action:'ai_continue'})).status,409);assert.equal(posts,1)}finally{globalThis.fetch=original}
 }
});

test('only individually approved actions can be previewed, without any HighLevel request',async()=>{
 const {req,env,sql}=fixture(),original=globalThis.fetch;let calls=0;globalThis.fetch=async()=>{calls++;return Response.json({contact:contact()})};
 try{
  env.GHL_DECISIONS_ALLOWED='website_agreed';
  const r=await req('preview',{action:'webai_agreed'});assert.equal(r.status,403);
  delete env.GHL_DECISIONS_ALLOWED;assert.equal((await req('preview',{action:'ai_off_confirmed'})).status,403);
  assert.equal(calls,0);assert.equal(sql.prepare('SELECT count(*) n FROM deal_decisions').get().n,0);
 }finally{globalThis.fetch=original}
});
test('revoking an action between preview and confirmation sends nothing and expires the preview',async()=>{
 const {req,env,sql}=fixture(),original=globalThis.fetch;let posts=0;
 globalThis.fetch=async(url,opt)=>{if(opt?.method==='POST'){posts++;return Response.json({tags:['peloni-deal-webai-agreed'],tagsAdded:['peloni-deal-webai-agreed']})}return Response.json({contact:contact()})};
 try{
  env.GHL_DECISIONS_ALLOWED='webai_agreed';const p=await req('preview',{action:'webai_agreed'});assert.equal(p.status,200);
  env.GHL_DECISIONS_ALLOWED='';const c=await req('confirm',{decision_id:p.decision_id});assert.equal(c.status,403);
  assert.equal(posts,0);assert.equal(sql.prepare('SELECT status FROM deal_decisions').get().status,'expired');
 }finally{globalThis.fetch=original}
});

test('sandbox confirmation rejects ordinary addresses and never writes to HighLevel',async()=>{
 const {env,req,sql}=fixture(), original=globalThis.fetch;
 let email='sales@example.com',writes=0;
 Object.assign(env,{GHL_DECISIONS_SIMULATED:'true',HIGHLEVEL_WRITE_TOKEN:undefined});
 globalThis.fetch=async(_url,options)=>{
  if(options.method==='POST')writes++;
  return Response.json({contact:{...contact(),email}});
 };
 try{
  assert.equal((await req('preview',{action:'webai_agreed'})).status,403);
  email='sales@example.invalid';
  const preview=await req('preview',{action:'webai_agreed'});
  assert.equal(preview.status,200);
  const input={decision_id:preview.decision_id};
  assert.equal((await req('confirm',input)).simulated,true);
  assert.equal((await req('confirm',input)).status,409);
  assert.equal(sql.prepare("SELECT count(*) n FROM deal_decisions WHERE status='done'").get().n,1);
  assert.equal(writes,0);
 }finally{globalThis.fetch=original;sql.close()}
});
