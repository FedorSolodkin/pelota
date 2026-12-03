import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createLinkedContact} from '../deal-sync/contact-create.mjs';
const create=(env,input,options)=>createLinkedContact(env,input,{clock:()=>100,...options});
function fixture(){
 const sql=new DatabaseSync(':memory:');sql.exec('CREATE TABLE clients(id TEXT PRIMARY KEY,owner TEXT,reserved_until INTEGER,updated_at INTEGER,highlevel_id TEXT,email TEXT,contact_name TEXT,company TEXT)');
 sql.exec(readFileSync(new URL('../deal-sync/contact-create.sql',import.meta.url),'utf8'));
 sql.exec(readFileSync(new URL('../deal-sync/schema.sql',import.meta.url),'utf8'));
 const clientId='11111111-1111-4111-8111-111111111111';sql.prepare("INSERT INTO clients VALUES(?,'owner',500,1,'','user@example.com','Test Person','Test Business')").run(clientId);
 const db={prepare(q){const stmt=sql.prepare(q);return {bind(...v){return {async first(){return stmt.get(...v)||null},async run(){return {meta:{changes:Number(stmt.run(...v).changes)}}},_exec(){return {meta:{changes:Number(stmt.run(...v).changes)}}}}}}},async batch(stmts){sql.exec('BEGIN');try{const result=stmts.map(s=>s._exec());sql.exec('COMMIT');return result}catch(e){sql.exec('ROLLBACK');throw e}}};
 return {sql,clientId,env:{DB:db,HIGHLEVEL_LOCATION_ID:'sandbox',HIGHLEVEL_API_TOKEN:'read',HIGHLEVEL_WRITE_TOKEN:'write'}};
}
test('create links one verified contact and rejects an existing email',async()=>{
 const f=fixture(), input={clientId:f.clientId,user:'owner',now:100};let writes=0;
 const request=async(url,opt)=>{if(opt.method==='POST'){writes++;return Response.json({contact:{id:'new',locationId:'sandbox',email:'user@example.com'}})}return Response.json({contacts:[]})};
 assert.deepEqual(await create(f.env,input,{request}),{status:'created',contact_id:'new'});assert.equal(writes,1);assert.equal(f.sql.prepare('SELECT highlevel_id FROM clients').get().highlevel_id,'new');
 assert.equal((await create(f.env,input,{request})).status,'already_linked');
 const g=fixture();assert.equal((await create(g.env,input,{request:async()=>Response.json({contacts:[{id:'old',locationId:'sandbox'}]})})).status,'existing_contact');
});
test('uncertain response is recorded and never retried automatically',async()=>{
 const f=fixture(),input={clientId:f.clientId,user:'owner',now:100};let writes=0;
 const request=async(_url,opt)=>{if(opt.method==='POST'){writes++;throw Error('timeout')}return Response.json({contacts:[]})};
 assert.equal((await create(f.env,input,{request})).status,'uncertain');assert.equal((await create(f.env,input,{request})).status,'blocked');assert.equal(writes,1);assert.equal(f.sql.prepare('SELECT status FROM contact_creation_attempts').get().status,'uncertain');
});
test('lost ownership while creating cannot silently link another card',async()=>{
 const f=fixture(),input={clientId:f.clientId,user:'owner',now:100};
 const request=async(_url,opt)=>{if(opt.method==='POST'){f.sql.prepare("UPDATE clients SET owner='other' WHERE id=?").run(f.clientId);return Response.json({contact:{id:'new',locationId:'sandbox',email:'user@example.com'}})}return Response.json({contacts:[]})};
 assert.equal((await create(f.env,input,{request})).status,'uncertain');assert.equal(f.sql.prepare('SELECT highlevel_id FROM clients').get().highlevel_id,'');
});
test('a stale card version cannot trigger a lookup or write',async()=>{
 const f=fixture();let calls=0;
 const result=await create(f.env,{clientId:f.clientId,user:'owner',now:100,expectedUpdatedAt:0},{request:async()=>{calls++;throw Error('unexpected')}});
 assert.equal(result.status,'changed');assert.equal(calls,0);
});
test('expired reservation prevents a write or a delayed response from linking',async()=>{
 for(const expiryDuring of ['lookup','creation']){
  const f=fixture(),input={clientId:f.clientId,user:'owner',now:100};let time=100,writes=0;
  const request=async(_url,opt)=>{if(opt.method==='POST'){writes++;time=500;return Response.json({contact:{id:'new',locationId:'sandbox',email:'user@example.com'}})}if(expiryDuring==='lookup')time=500;return Response.json({contacts:[]})};
  const result=await create(f.env,input,{request,clock:()=>time});
  assert.equal(result.status,expiryDuring==='lookup'?'changed':'uncertain');assert.equal(writes,expiryDuring==='lookup'?0:1);assert.equal(f.sql.prepare('SELECT highlevel_id FROM clients').get().highlevel_id,'');
 }
});
