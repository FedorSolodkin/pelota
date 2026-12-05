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
 assert.deepEqual(await create(f.env,input,{request}),{status:'created',contact_id:'new',assignment:{status:'disabled',reason:null,message:''}});assert.equal(writes,1);assert.equal(f.sql.prepare('SELECT highlevel_id FROM clients').get().highlevel_id,'new');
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

test('a contact created by an operator is assigned to that operator in HighLevel',async()=>{
 const f=fixture();f.env.CONTACT_ASSIGN_ENABLED='true';
 const contact={id:'new',locationId:'sandbox',email:'user@example.com'};const puts=[];
 const request=async(url,opt={})=>{const path=new URL(url).pathname;
  if(opt.method==='POST')return Response.json({contact});
  if(opt.method==='PUT'){puts.push(JSON.parse(opt.body));Object.assign(contact,JSON.parse(opt.body));return Response.json({succeded:true})}
  if(path==='/users/')return Response.json({users:[{id:'u-op',email:'operator@example.com'}]});
  if(path==='/contacts/new')return Response.json({contact});
  return Response.json({contacts:[]})};
 f.sql.prepare("UPDATE clients SET owner='operator@example.com'").run();
 const r=await create(f.env,{clientId:f.clientId,user:'operator@example.com',now:100},{request});
 assert.equal(r.status,'created');assert.deepEqual(r.assignment,{status:'assigned',reason:null,message:'The contact is assigned to you in HighLevel.'});
 assert.deepEqual(puts,[{assignedTo:'u-op'}]);
 // If the operator has no HighLevel user, the contact is still created and linked; the reason is shown.
 const g=fixture();g.env.CONTACT_ASSIGN_ENABLED='true';g.sql.prepare("UPDATE clients SET owner='nobody@example.com'").run();
 const contact2={id:'new',locationId:'sandbox',email:'user@example.com'};
 const r2=await create(g.env,{clientId:g.clientId,user:'nobody@example.com',now:100},{request:async(url,opt={})=>{const path=new URL(url).pathname;if(opt.method==='POST')return Response.json({contact:contact2});if(path==='/users/')return Response.json({users:[]});if(path==='/contacts/new')return Response.json({contact:contact2});return Response.json({contacts:[]})}});
 assert.equal(r2.status,'created');assert.equal(r2.assignment.reason,'operator_not_in_highlevel');assert.match(r2.assignment.message,/No HighLevel user matches your email/);
 assert.equal(g.sql.prepare('SELECT highlevel_id FROM clients').get().highlevel_id,'new');
});
