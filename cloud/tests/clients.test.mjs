import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {clientsApi} from '../clients-api.mjs';
import {refreshPaymentSnapshot} from '../deal-sync/payment-snapshots.mjs';
import {refreshSubscriptionSnapshot} from '../deal-sync/subscription-snapshots.mjs';
import {refreshDocumentSnapshot} from '../deal-sync/document-snapshots.mjs';
const db=new DatabaseSync(':memory:');
db.exec(readFileSync(new URL('../schema.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../clients-schema.sql',import.meta.url),'utf8'));
db.exec(readFileSync(new URL('../deal-sync/schema.sql',import.meta.url),'utf8'));
db.exec(readFileSync(new URL('../deal-sync/payment-snapshots.sql',import.meta.url),'utf8'));
db.exec(readFileSync(new URL('../deal-sync/subscription-snapshots.sql',import.meta.url),'utf8'));
db.exec(readFileSync(new URL('../deal-sync/document-snapshots.sql',import.meta.url),'utf8'));
db.exec(readFileSync(new URL('../deal-sync/contact-sync.sql',import.meta.url),'utf8'));
db.exec(readFileSync(new URL('../deal-sync/contact-create.sql',import.meta.url),'utf8'));
const env={DB:{prepare(sql){const stmt=db.prepare(sql);return {async all(){return {results:stmt.all()}},bind(...args){return {async first(){return stmt.get(...args)||null},async all(){return {results:stmt.all(...args)}},async run(){return {meta:{changes:Number(stmt.run(...args).changes)}}},_exec(){const r=stmt.run(...args);return {meta:{changes:Number(r.changes)}}}}}}},async batch(stmts){db.exec('BEGIN');try{let out=stmts.map(s=>s._exec());db.exec('COMMIT');return out}catch(e){db.exec('ROLLBACK');throw e}}}};
async function request(path,data,user='one@example.com',now=1000){const url=new URL('https://operators.peloni.us'+path);let req=new Request(url,{method:data?'POST':'GET'});const res=await clientsApi(req,env,user,data,url,now);return {status:res.status,...await res.json()}}
test('paid invoice diagnostic is restricted to owner',async()=>{env.OWNER_EMAIL='owner@example.com';try{assert.equal((await request('/api/client-test-paid-invoice-check')).status,403)}finally{delete env.OWNER_EMAIL}});
test('evidence binding is restricted to owner and disabled until explicitly enabled',async()=>{
 env.OWNER_EMAIL='owner@example.com';try{
  assert.equal((await request('/api/client-evidence-bind',{clientId:'11111111-1111-4111-8111-111111111111'})).status,403);
  assert.equal((await request('/api/client-evidence-bind',{clientId:'11111111-1111-4111-8111-111111111111'},'owner@example.com')).status,503);
 }finally{delete env.OWNER_EMAIL}
});
test('paid invoice diagnostic reads only the test fixture and reports independent proof results',async()=>{
 const original=globalThis.fetch,id='6b0fd6e09ac2380e3afe5f58',contact='fixture-contact';let requests=[];
 const invoice={_id:id,invoiceNumber:2,contactDetails:{id:contact},altType:'location',altId:'sandbox',liveMode:false,status:'paid',currency:'USD',amountPaid:196.75,total:196.75,amountDue:0,updatedAt:'2026-12-03T00:00:00Z'};
 const tx={_id:'tx',entityType:'invoice',entityId:id,entitySource:{type:'invoice',id},contactId:contact,altType:'location',altId:'sandbox',liveMode:false,status:'succeeded',currency:'USD',amount:196.75,amountRefunded:0};
 Object.assign(env,{OWNER_EMAIL:'owner@example.com',HIGHLEVEL_API_TOKEN:'fixture-token',HIGHLEVEL_LOCATION_ID:'sandbox'});
 try{
  globalThis.fetch=async(url,options)=>{const u=new URL(url);requests.push(u.pathname);assert.equal(options.method,undefined);if(u.pathname==='/invoices/'+id)return Response.json(invoice);if(u.pathname==='/invoices/')return Response.json({invoices:[invoice],total:1});if(u.pathname==='/payments/transactions')return Response.json({data:[tx],totalCount:1});if(u.pathname==='/payments/transactions/tx')return Response.json(tx);throw Error('unexpected path')};
  let result=await request('/api/client-test-paid-invoice-check',null,'owner@example.com');assert.deepEqual(result,{status:200,result:'checked',matching_invoices:1,transaction_count:1,invoice_proof:true,transaction_proof:true});assert.equal(requests.length,4);
  tx.amountRefunded=1;result=await request('/api/client-test-paid-invoice-check',null,'owner@example.com');assert.equal(result.invoice_proof,true);assert.equal(result.transaction_proof,false);
 }finally{globalThis.fetch=original;for(const k of ['OWNER_EMAIL','HIGHLEVEL_API_TOKEN','HIGHLEVEL_LOCATION_ID'])delete env[k]}
});
test('contact creation is disabled by default and requires confirmation',async()=>{
 assert.equal((await request('/api/client-contact-create-status')).enabled,false);
 assert.equal((await request('/api/client-contact-create',{id:'11111111-1111-4111-8111-111111111111',updated_at:1,confirm:true})).status,503);
 env.CONTACT_CREATE_ENABLED='true';try{assert.equal((await request('/api/client-contact-create',{id:'11111111-1111-4111-8111-111111111111',updated_at:1})).status,400)}finally{delete env.CONTACT_CREATE_ENABLED}
});
test('contact creation route requires the current owned card and links once',async()=>{
 const now=Math.floor(Date.now()/1000),created=await request('/api/client-create',{company:'Create route fixture',contact_name:'Test Person',email:'route@example.invalid'},'one@example.com',now),id=created.id;
 await request('/api/client-claim',{id},'one@example.com',now);
 const card=(await request('/api/client?id='+id,null,'one@example.com',now)).client,original=globalThis.fetch;let writes=0;
 Object.assign(env,{CONTACT_CREATE_ENABLED:'true',HIGHLEVEL_API_TOKEN:'read',HIGHLEVEL_WRITE_TOKEN:'write',HIGHLEVEL_LOCATION_ID:'sandbox'});
 try{
  globalThis.fetch=async(_url,opt)=>{if(opt.method==='POST'){writes++;return Response.json({contact:{id:'route-contact',locationId:'sandbox',email:'route@example.invalid'}})}return Response.json({contacts:[]})};
  const payload={id,updated_at:card.updated_at,confirm:true};
  assert.equal((await request('/api/client-contact-create',payload,'other@example.com',now)).status,'not_owned');assert.equal(writes,0);
  assert.equal((await request('/api/client-contact-create',{...payload,updated_at:card.updated_at-1},'one@example.com',now)).status,'changed');assert.equal(writes,0);
  assert.equal((await request('/api/client-contact-create',payload,'one@example.com',now)).status,'created');assert.equal(writes,1);
  assert.equal(db.prepare('SELECT highlevel_id FROM clients WHERE id=?').get(id).highlevel_id,'route-contact');
 }finally{globalThis.fetch=original;for(const k of ['CONTACT_CREATE_ENABLED','HIGHLEVEL_API_TOKEN','HIGHLEVEL_WRITE_TOKEN','HIGHLEVEL_LOCATION_ID'])delete env[k]}
});
test('contact sync exposes only fresh observations of the current linked contact',async()=>{
 const {id}=await request('/api/client-create',{company:'Sync fixture',highlevel_id:'contactA'});
 env.CONTACT_SYNC_ENABLED='true';
 try{
  db.prepare("INSERT INTO contact_sync_snapshots(client_id,contact_id,state,tags_json,checked_at) VALUES(?,?,'ready',?,?)").run(id,'contactA','["tag"]',900);
  assert.deepEqual((await request('/api/client-contact-sync?id='+id)).tags,['tag']);
  assert.deepEqual((await request('/api/client-contact-sync?id='+id,null,'one@example.com',2201)).tags,[]);
  db.prepare('UPDATE clients SET highlevel_id=? WHERE id=?').run('contactB',id);
  const changed=await request('/api/client-contact-sync?id='+id);assert.equal(changed.state,'pending');assert.deepEqual(changed.tags,[]);
 }finally{delete env.CONTACT_SYNC_ENABLED}
});
test('client lifecycle, locking, notes, status history and duplicate protection',async()=>{
 db.prepare("INSERT INTO leads(name,phone,identity,status) VALUES('Acme','1234567890','123|acme','connected')").run();db.prepare("INSERT INTO calls(lead_id,operator,result,note,created_at,request_id) VALUES(1,'operator','connected','call note',900,'call-1')").run();
 let candidates=await request('/api/client-candidates');assert.equal(candidates.leads.length,1);
 let created=await request('/api/client-create',{lead_id:1});assert.equal(created.status,200);let id=created.id;
 assert.equal((await request('/api/client-create',{lead_id:1})).id,id);
 let client=await request('/api/client?id='+id);assert.equal(client.client.company,'Acme');assert.equal(client.calls[0].note,'call note');assert.equal(client.events[0].body,'interested');
 assert.equal((await request('/api/client-claim',{id})).status,200);assert.equal((await request('/api/client-claim',{id},'two@example.com')).status,409);
 let vals={id,updated_at:client.client.updated_at,company:'Acme',contact_name:'Jane',phone:'1234567890',email:'jane@example.com',address:'',website:'',highlevel_id:'',status:'meeting',note:'Meeting booked'};
 assert.equal((await request('/api/client-update',vals,'two@example.com')).status,409);assert.equal((await request('/api/client-update',vals)).status,200);
 assert.equal((await request('/api/client-update',vals)).status,409);
 client=await request('/api/client?id='+id);assert.equal(client.client.status,'meeting');assert.equal(client.client.contact_name,'Jane');assert(client.events.some(e=>e.body==='Meeting booked'));assert(client.events.some(e=>e.body==='meeting'));
 assert.equal((await request('/api/clients?q=Acme')).clients.length,1);assert.equal((await request('/api/client-candidates')).leads.length,0);
 assert.equal((await request('/api/client-claim',{id},'two@example.com',2801)).status,200);
 assert.equal(db.prepare('SELECT count(*) n FROM calls').get().n,1);
});
test('validate manual clients and stage list',async()=>{assert.equal((await request('/api/client-create',{company:''})).status,400);assert.equal((await request('/api/client-create',{company:'Example',highlevel_id:'../oops'})).status,400);assert.equal(Object.keys((await request('/api/client-stages')).stages).length,18);});
test('HighLevel access is disabled until configured and verifies location before returning data',async()=>{
 let created=await request('/api/client-create',{company:'Remote Example',highlevel_id:'contact123'});const id=created.id;
 let response=await request('/api/client-highlevel?id='+id);assert.equal(response.status,503);
 env.HIGHLEVEL_API_TOKEN='test-only';env.HIGHLEVEL_LOCATION_ID='expected';const original=globalThis.fetch;
 try {globalThis.fetch=async()=>new Response(JSON.stringify({contact:{locationId:'different',email:'private@example.com'}}),{status:200});response=await request('/api/client-highlevel?id='+id);assert.equal(response.status,404);assert.equal(response.contact,undefined);
 globalThis.fetch=async()=>Response.json({contact:{id:'wrong',locationId:'expected'}});response=await request('/api/client-highlevel?id='+id);assert.equal(response.status,404);
 globalThis.fetch=async(url)=>new Response(JSON.stringify(String(url).endsWith('/notes')?{notes:[{bodyText:'note'}]}:{contact:{id:'contact123',locationId:'expected',contactName:'Test',email:'test@example.com'}}),{status:200});response=await request('/api/client-highlevel?id='+id);assert.equal(response.status,200);assert.equal(response.contact.name,'Test');assert.equal(response.notes[0].body,'note');assert(!JSON.stringify(response).includes('test-only'));
 } finally {globalThis.fetch=original;delete env.HIGHLEVEL_API_TOKEN;delete env.HIGHLEVEL_LOCATION_ID;}
});
test('HighLevel search requires a query and filters foreign-location results',async()=>{
 assert.equal((await request('/api/client-highlevel-search?q=ab')).status,400);
 env.HIGHLEVEL_API_TOKEN='test-only';env.HIGHLEVEL_LOCATION_ID='expected';const original=globalThis.fetch;
 try {globalThis.fetch=async(url,options)=>{assert.equal(options.method,'POST');assert.equal(JSON.parse(options.body).query,'Acme');return new Response(JSON.stringify({contacts:[{id:'one',locationId:'expected',contactName:'Acme'},{id:'two',locationId:'other',contactName:'Other'}]}),{status:200})};const response=await request('/api/client-highlevel-search?q=Acme');assert.equal(response.status,200);assert.deepEqual(response.contacts.map(x=>x.id),['one']);} finally {globalThis.fetch=original;delete env.HIGHLEVEL_API_TOKEN;delete env.HIGHLEVEL_LOCATION_ID;}
});
test('exact email lookup rejects malformed input and surfaces ambiguity',async()=>{
 assert.equal((await request('/api/client-highlevel-lookup?email=bad')).status,400);
 env.HIGHLEVEL_API_TOKEN='test-only';env.HIGHLEVEL_LOCATION_ID='expected';const original=globalThis.fetch;
 try{
  globalThis.fetch=async()=>Response.json({contacts:[{id:'one',locationId:'expected'},{id:'two',locationId:'expected'}]});
  assert.equal((await request('/api/client-highlevel-lookup?email=test%40example.com')).status,'ambiguous');
 }finally{globalThis.fetch=original;delete env.HIGHLEVEL_API_TOKEN;delete env.HIGHLEVEL_LOCATION_ID}
});
test('invoice discovery is owner-only and returns unconfirmed candidates scoped to the linked contact',async()=>{
 const {id}=await request('/api/client-create',{company:'Invoice test',highlevel_id:'contact123'});
 env.OWNER_EMAIL='owner@example.com';env.HIGHLEVEL_API_TOKEN='test-only';env.HIGHLEVEL_LOCATION_ID='expected';const original=globalThis.fetch;
 try{
  assert.equal((await request('/api/client-invoice-candidates?id='+id+'&mode=test')).status,403);
  globalThis.fetch=async url=>{const u=new URL(url);assert.equal(u.searchParams.get('contactId'),'contact123');return Response.json(u.pathname==='/invoices/'?{invoices:[{_id:'inv',altId:'expected',altType:'location',contactDetails:{id:'contact123'},liveMode:false,status:'paid'}],total:1}:{data:[{_id:'tx',altId:'expected',altType:'location',contactId:'contact123',liveMode:false,entityType:'invoice',entityId:'inv'}],totalCount:1})};
  const found=await request('/api/client-invoice-candidates?id='+id+'&mode=test',null,'owner@example.com');assert.equal(found.status,200);assert.deepEqual(found.candidates[0].transactionIds,['tx']);assert.match(found.notice,/не подтверждение оплаты/);
  assert.equal((await request('/api/client-invoice-candidates?id='+id+'&mode=other',null,'owner@example.com')).status,400);
 }finally{globalThis.fetch=original;delete env.OWNER_EMAIL;delete env.HIGHLEVEL_API_TOKEN;delete env.HIGHLEVEL_LOCATION_ID}
});
test('payment and agreement stages cannot be set by manual API',async()=>{
 let created=await request('/api/client-create',{company:'Safeguard',package_type:'webai'});const id=created.id;
 let snapshot=await request('/api/client?id='+id);assert.equal(snapshot.client.package_type,'webai');await request('/api/client-claim',{id});
 let payload={id,updated_at:snapshot.client.updated_at,company:'Safeguard',status:'deposit',package_type:'webai',note:''};
 assert.equal((await request('/api/client-update',payload)).status,400);
 snapshot=await request('/api/client?id='+id);assert.equal(snapshot.client.status,'interested');
 assert.equal((await request('/api/client-update',{...payload,status:'contract_signed'})).status,400);
 assert.equal((await request('/api/client-update',{...payload,status:'meeting'})).status,200);
});
test('existing unverified stage is preserved but cannot be newly applied',async()=>{
 let created=await request('/api/client-create',{company:'Legacy'});const id=created.id;
 db.prepare('UPDATE clients SET status=? WHERE id=?').run('deposit',id);
 let snapshot=await request('/api/client?id='+id);await request('/api/client-claim',{id});
 let payload={id,updated_at:snapshot.client.updated_at,company:'Legacy',status:'deposit',note:'check later',package_type:'website'};
 assert.equal((await request('/api/client-update',payload)).status,200);
 snapshot=await request('/api/client?id='+id);assert.equal(snapshot.client.status,'deposit');assert.equal(snapshot.client.package_type,'website');
});
test('deal streams show only recorded evidence and remain independent',async()=>{
 const created=await request('/api/client-create',{company:'Independent',highlevel_id:'stream-test',package_type:'webai'});
 let result=await request('/api/client-deal-streams?id='+created.id);assert.equal(result.streams,null);
 db.prepare('INSERT INTO deal_sync_events(source,event_id,deal_id,contact_id,event,occurred_at,payload_hash,received_at) VALUES(?,?,?,?,?,?,?,?)').run('verified','one',created.id,'stream-test','contract_sent','2026-12-03T00:00:00Z','x',1);
 result=await request('/api/client-deal-streams?id='+created.id);assert.equal(result.streams.website,'contract_sent');assert.equal(result.streams.ai,'none');assert.equal(result.complete,false);
 db.prepare('INSERT INTO deal_sync_events(source,event_id,deal_id,contact_id,event,occurred_at,payload_hash,received_at) VALUES(?,?,?,?,?,?,?,?)').run('verified','two',created.id,'stream-test','ai_trial_started','2026-12-03T00:01:00Z','y',2);
 result=await request('/api/client-deal-streams?id='+created.id);assert.equal(result.streams.website,'contract_sent');assert.equal(result.streams.ai,'trial');
});
test('sync diagnostics are owner-only and scoped to the requested deal',async()=>{
 env.OWNER_EMAIL='owner@example.com';
 try{
  const created=await request('/api/client-create',{company:'Health test',highlevel_id:'health-contact',package_type:'website'});
  db.prepare("INSERT INTO payment_snapshots(invoice_id,transaction_id,deal_id,contact_id,package_type,event,amount_cents,live_mode,status,last_error) VALUES('health-inv','health-tx',?,'health-contact','website','deposit_paid',19675,1,'unknown','unavailable')").run(created.id);
  assert.equal((await request('/api/client-sync-health?id='+created.id,undefined,'operator@example.com')).status,403);
  const result=await request('/api/client-sync-health?id='+created.id,undefined,'owner@example.com');assert.equal(result.status,200);assert.equal(result.sync_enabled,false);assert.equal(result.groups[0].items[0].last_error,'unavailable');
  assert(!JSON.stringify(result).includes('health-inv'));
 }finally{delete env.OWNER_EMAIL}
});
test('manual delivery and its correction are scoped to the same deal',async()=>{
 const created=await request('/api/client-create',{company:'Delivery test',highlevel_id:'delivery-contact',package_type:'website'});await request('/api/client-claim',{id:created.id});
 let snap=await request('/api/client?id='+created.id);
 const payload={id:created.id,updated_at:snap.client.updated_at,company:'Delivery test',highlevel_id:'delivery-contact',status:'delivered',package_type:'website'};
 assert.equal((await request('/api/client-update',payload)).status,200);
 let streams=await request('/api/client-deal-streams?id='+created.id);assert.equal(streams.streams.siteDelivered,true);
 snap=await request('/api/client?id='+created.id);assert.equal((await request('/api/client-update',{...payload,updated_at:snap.client.updated_at,status:'meeting'})).status,200);
 streams=await request('/api/client-deal-streams?id='+created.id);assert.equal(streams.streams.siteDelivered,false);
 assert.deepEqual(db.prepare("SELECT event FROM deal_sync_events WHERE deal_id=? ORDER BY occurred_at").all(created.id).map(x=>x.event),['site_delivered','site_delivery_revoked']);
});
test('changing the contact revokes delivery for the previous contact',async()=>{
 const created=await request('/api/client-create',{company:'Contact change',highlevel_id:'old-contact',package_type:'website'});await request('/api/client-claim',{id:created.id});
 let snap=await request('/api/client?id='+created.id);
 const payload={id:created.id,updated_at:snap.client.updated_at,company:'Contact change',highlevel_id:'old-contact',status:'delivered',package_type:'website'};
 assert.equal((await request('/api/client-update',payload)).status,200);
 snap=await request('/api/client?id='+created.id);assert.equal((await request('/api/client-update',{...payload,updated_at:snap.client.updated_at,highlevel_id:'new-contact'})).status,200);
 snap=await request('/api/client?id='+created.id);assert.equal((await request('/api/client-update',{...payload,updated_at:snap.client.updated_at})).status,200);
 const streams=await request('/api/client-deal-streams?id='+created.id);assert.equal(streams.streams.siteDelivered,false);
});
test('binding resets prevent old events and payment bindings returning after relinking or package changes',async()=>{
 const {id}=await request('/api/client-create',{company:'Binding reset',highlevel_id:'old',package_type:'website'});
 await request('/api/client-claim',{id});
 db.prepare("INSERT INTO deal_sync_events(source,event_id,deal_id,contact_id,event,occurred_at,payload_hash,received_at) VALUES('verified','binding-old',?,'old','contract_sent','2099-01-01T00:15:00.000Z','x',900)").run(id);
 db.prepare("INSERT INTO payment_snapshots(invoice_id,transaction_id,deal_id,contact_id,package_type,event,amount_cents,live_mode,status,checked_at) VALUES('binding-inv','binding-tx',?,'old','website','final_paid',59025,1,'confirmed',1000)").run(id);
 db.prepare("INSERT INTO subscription_snapshots(subscription_id,provider_subscription_id,transaction_id,deal_id,contact_id,package_type,amount_cents,live_mode,status,checked_at) VALUES('binding-sub','binding-provider','binding-sub-tx',?,'old','webai',44900,1,'confirmed',1000)").run(id);
 db.prepare("INSERT INTO document_snapshots(document_id,document_name,kind,deal_id,contact_id,package_type,live_mode,status,checked_at) VALUES('binding-doc','CSA','csa',?,'old','website',1,'confirmed',1000)").run(id);
 let snap=await request('/api/client?id='+id);const data={id,company:'Binding reset',status:'interested',package_type:'website'};
 assert.equal((await request('/api/client-update',{...data,updated_at:snap.client.updated_at,highlevel_id:'new'})).status,200);
 let row=db.prepare("SELECT status,last_error,next_check_at FROM payment_snapshots WHERE invoice_id='binding-inv'").get();
 assert.equal(row.status,'unknown');assert.equal(row.last_error,'binding_changed');assert(row.next_check_at>1000000);
 await assert.rejects(refreshPaymentSnapshot(env,'binding-inv',true,1001),/binding not found/);
 await assert.rejects(refreshSubscriptionSnapshot(env,'binding-sub',true,1001),/binding not found/);
 await assert.rejects(refreshDocumentSnapshot(env,'binding-doc',true,1001),/binding not found/);
 snap=await request('/api/client?id='+id);assert.equal((await request('/api/client-update',{...data,updated_at:snap.client.updated_at,highlevel_id:'old'})).status,200);
 let result=await request('/api/client-deal-streams?id='+id);assert.equal(result.streams.website,'none');assert.equal(result.streams.websitePaid,false);
 snap=await request('/api/client?id='+id);assert.equal((await request('/api/client-update',{...data,updated_at:snap.client.updated_at,highlevel_id:'old',package_type:'webai'})).status,200);
 result=await request('/api/client-deal-streams?id='+id);assert.equal(result.streams.website,'none');assert.equal(result.complete,false);
});
