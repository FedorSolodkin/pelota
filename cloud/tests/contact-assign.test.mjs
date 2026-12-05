import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {assignContactToOperator} from '../deal-sync/contact-assign.mjs';
import {clientsApi} from '../clients-api.mjs';

const base={CONTACT_ASSIGN_ENABLED:'true',HIGHLEVEL_API_TOKEN:'read',HIGHLEVEL_WRITE_TOKEN:'write',HIGHLEVEL_LOCATION_ID:'loc'};
// In-memory HighLevel: users of the location and one contact.
function fakeHighLevel({users=[{id:'u-anna',email:'Anna@Example.com'},{id:'u-boris',email:'boris@example.com'}],assignedTo='u-boris',putApplies=true,putThrows=false,down=false}={}){
 const state={contact:{id:'c1',locationId:'loc',assignedTo},puts:[],tokens:[]};
 const request=async(url,options={})=>{
  const u=new URL(url);state.tokens.push([options.method||'GET',options.headers.Authorization]);
  if(down)return new Response('unavailable',{status:503});
  if(options.method==='PUT'){state.puts.push(JSON.parse(options.body));if(putApplies)state.contact={...state.contact,...JSON.parse(options.body)};if(putThrows)throw Error('response lost');return Response.json({succeded:true})}
  if(u.pathname==='/users/'){assert.equal(u.searchParams.get('locationId'),'loc');return Response.json({users})}
  if(u.pathname==='/contacts/c1')return Response.json({contact:state.contact});
  return new Response('not found',{status:404});
 };
 return {state,request};
}

test('disabled by default and skipped without a linked contact',async()=>{
 const hl=fakeHighLevel();
 assert.deepEqual(await assignContactToOperator({...base,CONTACT_ASSIGN_ENABLED:undefined},{contactId:'c1',operatorEmail:'anna@example.com'},hl),{status:'disabled'});
 assert.deepEqual(await assignContactToOperator(base,{contactId:'',operatorEmail:'anna@example.com'},hl),{status:'skipped',reason:'no_contact'});
 assert.equal(hl.state.tokens.length,0);
});

test('assigns the contact to the HighLevel user with the operator email and confirms by re-reading',async()=>{
 const hl=fakeHighLevel();
 assert.deepEqual(await assignContactToOperator(base,{contactId:'c1',operatorEmail:'anna@example.com'},hl),{status:'assigned',userId:'u-anna'});
 assert.deepEqual(hl.state.puts,[{assignedTo:'u-anna'}]);
 // Reads use the read token, the single write uses the write token.
 assert.deepEqual(hl.state.tokens.filter(([m])=>m==='PUT').map(([,t])=>t),['Bearer write']);
 assert.ok(hl.state.tokens.filter(([m])=>m==='GET').every(([,t])=>t==='Bearer read'));
});

test('verified configured user mapping avoids the users endpoint and confirms assignment',async()=>{
 const hl=fakeHighLevel();
 const env={...base,HIGHLEVEL_USER_MAP:JSON.stringify({'anna@example.com':'u-anna'})};
 assert.deepEqual(await assignContactToOperator(env,{contactId:'c1',operatorEmail:'Anna@Example.com'},hl),{status:'assigned',userId:'u-anna'});
 assert.deepEqual(hl.state.puts,[{assignedTo:'u-anna'}]);
 assert.equal(hl.state.tokens.length,3);
});

test('invalid configured mapping refuses assignment',async()=>{
 const hl=fakeHighLevel();
 assert.equal((await assignContactToOperator({...base,HIGHLEVEL_USER_MAP:'{'},{contactId:'c1',operatorEmail:'anna@example.com'},hl)).status,'failed');
 assert.equal(hl.state.puts.length,0);
});

test('does not write when the contact is already assigned to the operator',async()=>{
 const hl=fakeHighLevel({assignedTo:'u-anna'});
 assert.deepEqual(await assignContactToOperator(base,{contactId:'c1',operatorEmail:'anna@example.com'},hl),{status:'already',userId:'u-anna'});
 assert.equal(hl.state.puts.length,0);
});

test('never guesses the user: missing, ambiguous or deleted users are refused without a write',async()=>{
 for(const [users,reason] of [[[{id:'u-x',email:'x@example.com'}],'operator_not_in_highlevel'],[[{id:'u1',email:'anna@example.com'},{id:'u2',email:'ANNA@example.com'}],'ambiguous_highlevel_user'],[[{id:'u1',email:'anna@example.com',deleted:true}],'operator_not_in_highlevel']]){
  const hl=fakeHighLevel({users});
  assert.deepEqual(await assignContactToOperator(base,{contactId:'c1',operatorEmail:'anna@example.com'},hl),{status:'failed',reason});
  assert.equal(hl.state.puts.length,0);
 }
});

test('a contact from another location is refused without a write',async()=>{
 const hl=fakeHighLevel();hl.state.contact.locationId='other';
 assert.deepEqual(await assignContactToOperator(base,{contactId:'c1',operatorEmail:'anna@example.com'},hl),{status:'failed',reason:'contact_outside_location'});
 assert.equal(hl.state.puts.length,0);
});

test('a lost or ignored write is reported as not confirmed; a lost response that did apply counts as assigned',async()=>{
 let hl=fakeHighLevel({putApplies:false});
 assert.deepEqual(await assignContactToOperator(base,{contactId:'c1',operatorEmail:'anna@example.com'},hl),{status:'failed',reason:'not_confirmed'});
 hl=fakeHighLevel({putThrows:true,putApplies:true});
 assert.deepEqual(await assignContactToOperator(base,{contactId:'c1',operatorEmail:'anna@example.com'},hl),{status:'assigned',userId:'u-anna'});
 hl=fakeHighLevel({down:true});
 assert.deepEqual(await assignContactToOperator(base,{contactId:'c1',operatorEmail:'anna@example.com'},hl),{status:'failed',reason:'users_unavailable'});
 assert.deepEqual(await assignContactToOperator({...base,HIGHLEVEL_WRITE_TOKEN:''},{contactId:'c1',operatorEmail:'anna@example.com'},fakeHighLevel()),{status:'failed',reason:'not_configured'});
});

test('«Взять в работу» claims the card, assigns in HighLevel, logs it, and still claims when HighLevel fails',async()=>{
 const db=new DatabaseSync(':memory:');for(const f of ['schema.sql','clients-schema.sql'])db.exec(readFileSync(new URL('../'+f,import.meta.url),'utf8'));
 db.prepare("INSERT INTO clients(id,company,highlevel_id,created_at,updated_at) VALUES('11111111-1111-4111-8111-111111111111','Fictional Co','c1',1,1),('22222222-2222-4222-8222-222222222222','No Contact Co','',1,1)").run();
 const env={...base,DB:{prepare(sql){const stmt=db.prepare(sql);return {bind(...a){return {async first(){return stmt.get(...a)||null},async all(){return {results:stmt.all(...a)}},async run(){return {meta:{changes:Number(stmt.run(...a).changes)}}}}}}}}};
 const claim=async(id,user,now)=>{const url=new URL('https://crm.example/api/client-claim');const res=await clientsApi(new Request(url,{method:'POST'}),env,user,{id},url,now);return {status:res.status,...await res.json()}};
 const events=id=>db.prepare("SELECT actor,body FROM client_events WHERE client_id=? AND kind='highlevel' ORDER BY created_at,rowid").all(id).map(x=>({...x}));
 const original=globalThis.fetch;
 try{
  let hl=fakeHighLevel();globalThis.fetch=hl.request;
  let r=await claim('11111111-1111-4111-8111-111111111111','anna@example.com',1000);
  assert.equal(r.status,200);assert.equal(r.client.owner,'anna@example.com');assert.equal(r.client.highlevel_id,undefined);
  assert.deepEqual(r.assignment,{status:'assigned',reason:null,message:'The contact is assigned to you in HighLevel.'});
  assert.equal(hl.state.contact.assignedTo,'u-anna');
  assert.deepEqual(events('11111111-1111-4111-8111-111111111111'),[{actor:'anna@example.com',body:'HighLevel: contact assigned to anna@example.com'}]);
  // Taking it again: no second write, no second log line.
  r=await claim('11111111-1111-4111-8111-111111111111','anna@example.com',1100);
  assert.equal(r.assignment.status,'already');assert.equal(hl.state.puts.length,1);assert.equal(events('11111111-1111-4111-8111-111111111111').length,1);
  // Another operator cannot take it while reserved, and HighLevel is not touched.
  r=await claim('11111111-1111-4111-8111-111111111111','boris@example.com',1200);assert.equal(r.status,409);assert.equal(hl.state.puts.length,1);
  // After the reservation expires, HighLevel being down does not block the claim.
  hl=fakeHighLevel({down:true,assignedTo:'u-anna'});globalThis.fetch=hl.request;
  r=await claim('11111111-1111-4111-8111-111111111111','boris@example.com',3000);
  assert.equal(r.status,200);assert.equal(r.client.owner,'boris@example.com');assert.equal(r.assignment.status,'failed');
  assert.match(r.assignment.message,/You still own the CRM record/);
  assert.match(events('11111111-1111-4111-8111-111111111111').at(-1).body,/not assigned to boris@example.com \(users_unavailable\)/);
  // A card without a linked contact: claimed, nothing sent.
  r=await claim('22222222-2222-4222-8222-222222222222','anna@example.com',1000);
  assert.equal(r.status,200);assert.equal(r.assignment.status,'skipped');assert.equal(r.assignment.message,'');
  // Disabled: claim works exactly as before, no HighLevel requests.
  delete env.CONTACT_ASSIGN_ENABLED;hl=fakeHighLevel();globalThis.fetch=hl.request;
  r=await claim('22222222-2222-4222-8222-222222222222','anna@example.com',1100);assert.equal(r.assignment.status,'disabled');assert.equal(hl.state.tokens.length,0);
 }finally{globalThis.fetch=original;db.close()}
});
