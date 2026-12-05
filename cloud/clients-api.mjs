import {scoped,isAdmin} from './client-access.mjs';
import {evidence} from './deal-evidence.mjs';
import {stages} from './client-stages.mjs';
import {decisionsApi} from './deal-sync/decisions.mjs';
import {projectContact,eventFingerprint} from './deal-sync/store.mjs';
import {dealComplete} from './deal-sync/model.mjs';
import {discoverInvoiceCandidates} from './deal-sync/invoice-discovery.mjs';
import {lookupContactByEmail} from './deal-sync/contact-lookup.mjs';
import {createLinkedContact} from './deal-sync/contact-create.mjs';
import {bindEvidence} from './deal-sync/bindings.mjs';
import {assignContactToOperator,assignmentMessages} from './deal-sync/contact-assign.mjs';
import {evidenceLiveMode,evidenceModeName,dealLiveMode,testDealsEnabled} from './deal-sync/evidence-mode.mjs';
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'}});
const clean=(v,n)=>String(v??'').trim().slice(0,n);
const uuid=()=>crypto.randomUUID();
const validId=s=>typeof s==='string'&&/^[a-f0-9-]{36}$/.test(s);
const manualStages=new Set(['interested','meeting','demo_ready','demo_done','delivered']);
const fields=['company','contact_name','phone','email','address','website','highlevel_id'];
function values(data){return fields.map((f)=>clean(data[f],f==='address'?500:f==='company'?200:250));}
function validate(vals){if(!vals[0])return "Please enter your company name";if(vals[6]&&!/^[a-zA-Z0-9_-]{1,100}$/.test(vals[6]))return "Invalid Contact ID HighLevel";return ''}
export async function clientsApi(req,env,user,data,url,now){
 const db=env.DB, path=url.pathname;
 const isolation=env.OPERATOR_CLIENT_ISOLATION==='true', personal=scoped(env,user);
 const decision=await decisionsApi(req,env,user,data,url,now);if(decision)return decision;
 if(req.method==='GET'&&path==='/api/client-evidence-bind-status'){
  // With ?id= the mode is the card's own (a test deal reads test records).
  const id=url.searchParams.get('id');let client=null;if(id!==null){if(!validId(id))return json({error:"Incorrect client"},400);client=await db.prepare('SELECT test_deal FROM clients WHERE id=?').bind(id).first();if(!client)return json({error:"Client not found"},404)}
  let mode=null;try{mode=evidenceModeName(dealLiveMode(env,client))}catch{}return json({enabled:mode!==null&&env.EVIDENCE_BINDING_ENABLED==='true'&&user===String(env.OWNER_EMAIL||'').toLowerCase(),evidence_mode:mode,test_deals:(()=>{try{return testDealsEnabled(env)}catch{return false}})()})};
 if(req.method==='POST'&&path==='/api/client-test-deal'){
  if(user!==String(env.OWNER_EMAIL||'').toLowerCase())return json({error:"Only the owner can mark test deals"},403);
  let enabled;try{enabled=testDealsEnabled(env)}catch{enabled=false}
  if(!enabled)return json({error:"Test trades disabled"},503);
  if(!validId(data?.id)||typeof data?.test_deal!=='boolean'||!Number.isInteger(data?.updated_at)||data.confirm!==true)return json({error:"Check the card and confirm the action"},400);
  const value=data.test_deal?1:0,next=Math.max(now,data.updated_at+1);
  // The mode can change only before any record is bound, so live and test
  // evidence are never mixed on one card and a live payment can never be hidden.
  const none=['payment_snapshots','subscription_snapshots','document_snapshots'].map(t=>`NOT EXISTS (SELECT 1 FROM ${t} WHERE deal_id=clients.id)`).join(' AND ');
  const result=await db.batch([
   db.prepare(`UPDATE clients SET test_deal=?,updated_at=? WHERE id=? AND updated_at=? AND test_deal<>? AND ${none} AND NOT EXISTS (SELECT 1 FROM deal_decisions WHERE client_id=clients.id AND status IN ('sending','uncertain'))`).bind(value,next,data.id,data.updated_at,value),
   db.prepare("INSERT INTO client_events(id,client_id,actor,kind,body,created_at) SELECT ?,?,?,'test_deal',?,? WHERE changes()=1").bind(uuid(),data.id,user,value?"The card is marked as a test transaction: payments are verified only against test records HighLevel":"Test trade marked unchecked",now)
  ]);
  if(!result[0].meta.changes)return json({error:"You cannot change the mode: the card has changed, there are already linked entries or an incomplete action"},409);
  return json({ok:true,test_deal:Boolean(value),updated_at:next});
 }
 if(req.method==='POST'&&path==='/api/client-evidence-bind'){
  if(user!==String(env.OWNER_EMAIL||'').toLowerCase())return json({error:"Only the owner can confirm bindings"},403);
  if(env.EVIDENCE_BINDING_ENABLED!=='true')return json({error:"Binding not available yet"},503);
  if(!validId(data?.clientId))return json({error:"Invalid card"},400);
  try{return json(await bindEvidence(env,data,now,user));}catch{return json({error:"Failed to confirm binding. Check the card, HighLevel entry and existing bindings."},409)}
 }
 if(req.method==='GET'&&path==='/api/client-contact-create-status')return json({enabled:env.CONTACT_CREATE_ENABLED==='true'});
 if(req.method==='POST'&&path==='/api/client-contact-create'){
  if(env.CONTACT_CREATE_ENABLED!=='true')return json({error:"Creating contacts is not yet available"},503);
  if(!validId(data?.id)||!Number.isInteger(data?.updated_at)||data.confirm!==true)return json({error:"Check the card and confirm creation"},400);
  try{return json(await createLinkedContact(env,{clientId:data.id,user,now,expectedUpdatedAt:data.updated_at}));}
  catch{return json({error:"Failed to verify creation. Check the card and journal before repeating."},503)}
 }
 if(req.method==='GET'&&path==='/api/client-highlevel-lookup'){
  const email=clean(url.searchParams.get('email'),254);
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return json({error:"Please enter a correct email"},400);
  if(!env.HIGHLEVEL_API_TOKEN||!env.HIGHLEVEL_LOCATION_ID)return json({error:"HighLevel connection not available"},503);
  try{return json(await lookupContactByEmail(env,email))}catch{return json({error:"Failed to check HighLevel matches"},502)}
 }
 if(req.method==='GET'&&path==='/api/client-contact-sync'){
  if(env.CONTACT_SYNC_ENABLED!=='true')return json({enabled:false});
  const id=url.searchParams.get('id');if(!validId(id))return json({error:"Incorrect client"},400);
  const row=await db.prepare(`SELECT s.state,s.tags_json,s.checked_at,s.last_error FROM clients c LEFT JOIN contact_sync_snapshots s ON s.client_id=c.id AND s.contact_id=c.highlevel_id WHERE c.id=?`).bind(id).first();
  if(!row)return json({error:"Client not found"},404);
  const fresh=row.state==='ready'&&Number.isInteger(row.checked_at)&&row.checked_at<=now&&now-row.checked_at<=1200;
  return json({enabled:true,state:fresh?'ready':row.state==='unavailable'?'unavailable':'pending',checked_at:fresh?row.checked_at:null,tags:fresh?JSON.parse(row.tags_json):[]});
 }
 if(req.method==='GET'&&path==='/api/client-invoice-candidates'){
  if(user!==String(env.OWNER_EMAIL||'').toLowerCase())return json({error:"Only the owner can search for accounts"},403);
  const id=url.searchParams.get('id'),mode=url.searchParams.get('mode');
  if(!validId(id)||!['test','live'].includes(mode))return json({error:"Incorrect client or mode"},400);
  const client=await db.prepare('SELECT highlevel_id,package_type FROM clients WHERE id=?').bind(id).first();
  if(!client)return json({error:"Client not found"},404);
  if(!client.highlevel_id)return json({error:"First, bind the contact HighLevel"},409);
  try{
   const candidates=await discoverInvoiceCandidates(env,client.highlevel_id,{liveMode:mode==='live'});
   return json({candidates,mode,notice:"Verify what the invoices are for before linking them. These results do not confirm payment."});
  }catch(e){const allowed=new Set(['HighLevel discovery unavailable','incomplete HighLevel discovery response','too many records to safely discover']);return json({error:"Failed to get full list of HighLevel accounts and transactions",reason:allowed.has(e?.message)?e.message:'request_failed'},502)}
 }
 if(req.method==='GET'&&path==='/api/client-sync-health'){
  if(user!==String(env.OWNER_EMAIL||'').toLowerCase())return json({error:"Only the owner can view diagnostics"},403);
  const id=url.searchParams.get('id');if(!validId(id))return json({error:"Incorrect client"},400);
  const client=await db.prepare('SELECT highlevel_id,package_type,test_deal FROM clients WHERE id=?').bind(id).first();
  if(!client)return json({error:"Client not found"},404);
  let mode;try{mode=Number(dealLiveMode(env,client))}catch{return json({error:"Reconciliation mode is configured incorrectly"},503)}
  const scope=[id,client.highlevel_id,client.package_type],tables=[['website','payment_snapshots'],['ai','subscription_snapshots'],['document','document_snapshots']];
  const entries=await Promise.all(tables.map(async([type,table])=>{
   const result=await db.prepare(`SELECT status,checked_at,last_attempt,last_error,next_check_at FROM ${table} WHERE deal_id=? AND contact_id=? AND package_type=? AND live_mode=? ORDER BY next_check_at LIMIT 50`).bind(...scope,mode).all();
   return {type,items:result.results};
  }));
  return json({sync_enabled:env.SYNC_SCHEDULER_ENABLED==='true',evidence_mode:evidenceModeName(Boolean(mode)),groups:entries});
 }
 if(req.method==='GET'&&path==='/api/client-deal-streams'){
  const id=url.searchParams.get('id');if(!validId(id))return json({error:"Incorrect client"},400);
  const client=await db.prepare('SELECT highlevel_id,package_type,test_deal FROM clients WHERE id=?').bind(id).first();
  if(!client)return json({error:"Client not found"},404);
  if(!client.highlevel_id)return json({streams:null,reason:"HighLevel contact not bound"});
  let liveMode;try{liveMode=dealLiveMode(env,client)}catch{return json({error:"Reconciliation mode is configured incorrectly"},503)}
  const state=await projectContact(db,client.highlevel_id,{dealId:id,packageType:client.package_type,now,liveMode});
  if(!state)return json({streams:null,reason:"There are no confirmed events yet",evidence_mode:evidenceModeName(liveMode)});
  const {seen,...streams}=state;
  return json({streams,complete:dealComplete(state,client.package_type),evidence_mode:evidenceModeName(liveMode)});
 }
 if(req.method==='GET'&&path==='/api/client-stages')return json({stages});
 if(req.method==='GET'&&path==='/api/clients'){
  const search=clean(url.searchParams.get('q'),100), term='%'+search.replace(/[\\%_]/g,'\\$&')+'%';
  const rows=await db.prepare(`SELECT id,lead_id,company,contact_name,phone,email,status,owner,reserved_until,updated_at,test_deal FROM clients WHERE ${personal?'assigned_operator=? AND test_deal=0 AND ':''}(company LIKE ? ESCAPE '\\' OR contact_name LIKE ? ESCAPE '\\' OR phone LIKE ? ESCAPE '\\' OR email LIKE ? ESCAPE '\\' ) ORDER BY updated_at DESC LIMIT 200`).bind(...(personal?[user]:[]),term,term,term,term).all();
  return json({clients:rows.results,limit:200});
 }
 if(req.method==='GET'&&path==='/api/client-candidates'){
  const rows=await db.prepare("SELECT l.id,l.name,l.phone FROM leads l WHERE l.status='connected' AND (?=0 OR (SELECT operator FROM calls WHERE lead_id=l.id AND result='connected' ORDER BY id DESC LIMIT 1)=?) AND NOT EXISTS (SELECT 1 FROM clients c WHERE c.lead_id=l.id) ORDER BY l.id DESC LIMIT 200").bind(Number(personal),user).all();return json({leads:rows.results});
 }
 if(req.method==='GET'&&path==='/api/client-highlevel-search'){
  const query=clean(url.searchParams.get('q'),100);if(query.length<3)return json({error:"Please enter at least three characters"},400);
  if(!env.HIGHLEVEL_API_TOKEN||!env.HIGHLEVEL_LOCATION_ID)return json({error:"HighLevel connection not available"},503);
  try{const response=await fetch('https://services.leadconnectorhq.com/contacts/search',{method:'POST',headers:{Authorization:'Bearer '+env.HIGHLEVEL_API_TOKEN,Version:'2021-07-28','Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({locationId:env.HIGHLEVEL_LOCATION_ID,query,page:1,pageLimit:20}),signal:AbortSignal.timeout(12000)});
   if(!response.ok)return json({error:"Could not find contacts in HighLevel"},502);const payload=await response.json();const contacts=(payload.contacts||[]).filter(c=>c.locationId===env.HIGHLEVEL_LOCATION_ID&&/^[a-zA-Z0-9_-]{1,100}$/.test(c.id||'')).slice(0,20).map(c=>({id:c.id,name:clean(c.contactName||c.name||[c.firstName,c.lastName].filter(Boolean).join(' '),250),company:clean(c.companyName||c.businessName,250),phone:clean(c.phone,100),email:clean(c.email,250)}));return json({contacts});
  }catch{return json({error:"Failed to contact HighLevel"},502)}
 }
 if(req.method==='GET'&&path==='/api/client-highlevel'){
  const id=url.searchParams.get('id');if(!validId(id))return json({error:"Incorrect client"},400);
  const c=await db.prepare('SELECT highlevel_id FROM clients WHERE id=?').bind(id).first();if(!c)return json({error:"Client not found"},404);
  if(!c.highlevel_id)return json({error:"Enter the HighLevel contact ID in the card"},400);
  if(!env.HIGHLEVEL_API_TOKEN||!env.HIGHLEVEL_LOCATION_ID)return json({error:"HighLevel synchronization is not enabled yet. The contact can be opened using the link."},503);
  try{const base='https://services.leadconnectorhq.com/contacts/'+encodeURIComponent(c.highlevel_id);const headers={Authorization:'Bearer '+env.HIGHLEVEL_API_TOKEN,Version:'2021-07-28',Accept:'application/json'};
   const response=await fetch(base,{headers,signal:AbortSignal.timeout(10000)});if(!response.ok)return json({error:"Failed to get HighLevel contact. Check integration access."},502);
   const payload=await response.json(), contact=payload.contact;if(!contact||contact.id!==c.highlevel_id||contact.locationId!==env.HIGHLEVEL_LOCATION_ID)return json({error:"Contact not found in Peloni workspace"},404);
   const notesResponse=await fetch(base+'/notes',{headers,signal:AbortSignal.timeout(10000)});let notes=[];if(notesResponse.ok){const payload=await notesResponse.json();notes=(payload.notes||[]).slice(0,100).map(n=>({body:clean(n.bodyText||n.body,4000),date:n.dateAdded||''}));}
   return json({evidence:evidence(contact),checked_at:Date.now(),contact:{name:clean(contact.contactName||contact.name||[contact.firstName,contact.lastName].filter(Boolean).join(' '),250),company:clean(contact.companyName,250),phone:clean(contact.phone,100),email:clean(contact.email,250),address:clean([contact.address1,contact.city,contact.state,contact.postalCode].filter(Boolean).join(', '),500),website:clean(contact.website,250),tags:Array.isArray(contact.tags)?contact.tags.slice(0,50).map(x=>clean(x,100)):[]},notes,notes_available:notesResponse.ok});
  }catch{return json({error:"Failed to contact HighLevel. Please try again later."},502)}
 }
 if(req.method==='GET'&&path==='/api/client'){
  const id=url.searchParams.get('id');if(!validId(id))return json({error:"Incorrect client"},400);
  const client=await db.prepare('SELECT * FROM clients WHERE id=?').bind(id).first();if(!client)return json({error:"Client not found"},404);
  const [events,calls]=await Promise.all([db.prepare('SELECT actor,kind,body,created_at FROM client_events WHERE client_id=? ORDER BY created_at DESC, rowid DESC LIMIT 200').bind(id).all(),client.lead_id?db.prepare('SELECT operator,result,note,created_at FROM calls WHERE lead_id=? ORDER BY created_at DESC LIMIT 100').bind(client.lead_id).all():Promise.resolve({results:[]})]);
  return json({client,events:events.results,calls:calls.results,me:user});
 }
 if(req.method!=='POST'||!path.startsWith('/api/client'))return null;
 if(path==='/api/client-create'){
  if(personal&&data.highlevel_id)return json({error:'Ask the administrator to link an existing HighLevel contact.'},403);
  let lead=null;if(data.lead_id!==undefined){if(!Number.isInteger(data.lead_id))return json({error:"Incorrect company"},400);lead=await db.prepare('SELECT id,name,phone,address,website FROM leads WHERE id=?').bind(data.lead_id).first();if(!lead)return json({error:"Company not found"},404);
   if(personal&&!await db.prepare("SELECT id FROM leads WHERE id=? AND ((reserved_by=? AND reserved_until>?) OR (status='connected' AND (SELECT operator FROM calls WHERE lead_id=leads.id AND result='connected' ORDER BY id DESC LIMIT 1)=?))").bind(lead.id,user,now,user).first())return json({error:'Lead is not assigned to you'},404);
   const old=await db.prepare('SELECT id FROM clients WHERE lead_id=?').bind(lead.id).first();if(old)return personal?json({error:'A client record already exists. Ask the administrator.'},409):json({id:old.id,existing:true});}
  const vals=values(lead?{company:lead.name,phone:lead.phone,address:lead.address,website:lead.website}:data);const error=validate(vals);if(error)return json({error},400);const packageType=clean(data.package_type,20);if(!['','website','webai','ai'].includes(packageType))return json({error:"Invalid package"},400);const id=uuid();
  try{await db.batch([db.prepare('INSERT INTO clients(id,lead_id,company,contact_name,phone,email,address,website,highlevel_id,status,package_type,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(id,lead?.id??null,...vals,'interested',packageType,now,now),db.prepare('INSERT INTO client_events(id,client_id,actor,kind,body,created_at) VALUES(?,?,?,?,?,?)').bind(uuid(),id,user,'status','interested',now),...(isolation?[db.prepare('UPDATE clients SET assigned_operator=? WHERE id=?').bind(user,id)]:[])]);}catch(e){if(lead){const old=await db.prepare('SELECT id FROM clients WHERE lead_id=?').bind(lead.id).first();if(old)return personal?json({error:'A client record already exists. Ask the administrator.'},409):json({id:old.id,existing:true});}throw e}return json({id});
 }
 const id=data.id;if(!validId(id))return json({error:"Incorrect client"},400);
 if(path==='/api/client-claim'){
  const claimed=await db.prepare(`UPDATE clients SET owner=?,reserved_until=? WHERE id=? AND (owner IS NULL OR owner=? OR reserved_until IS NULL OR reserved_until<=?) ${personal?'AND assigned_operator=? AND test_deal=0':''} RETURNING id,owner,reserved_until,highlevel_id`).bind(user,now+1800,id,user,now,...(personal?[user]:[])).first();
  if(!claimed)return json({error:"The client is already working for another employee"},409);
  const {highlevel_id:contactId,...client}=claimed;
  // The claim stands on its own; HighLevel only follows it. A failed
  // assignment is reported to the operator and logged, never rolled back.
  const assignment=isolation&&isAdmin(env,user)?{status:'skipped'}:await assignContactToOperator(env,{contactId,operatorEmail:user});
  if(['assigned','failed'].includes(assignment.status)){
   const body=assignment.status==='assigned'?"HighLevel: contact assigned to "+user:"HighLevel: contact not assigned to "+user+' ('+assignment.reason+')';
   try{await db.prepare("INSERT INTO client_events(id,client_id,actor,kind,body,created_at) VALUES(?,?,?,'highlevel',?,?)").bind(uuid(),id,user,body,now).run()}catch{}
  }
  const message=assignment.status==='failed'?assignmentMessages[assignment.reason]||assignmentMessages.failed:assignmentMessages[assignment.status]||'';
  return json({client,assignment:{status:assignment.status,reason:assignment.reason||null,message}});
 }
 if(path==='/api/client-release'){await db.prepare('UPDATE clients SET owner=NULL,reserved_until=NULL WHERE id=? AND owner=?').bind(id,user).run();return json({ok:true});}
 if(path==='/api/client-update'){
  const vals=values(data);let err=validate(vals);if(err)return json({error:err},400);if(!Object.hasOwn(stages,data.status))return json({error:"Incorrect status"},400);
  const current=await db.prepare('SELECT status,updated_at,package_type,highlevel_id FROM clients WHERE id=? AND owner=? AND reserved_until>?').bind(id,user,now).first();if(!current)return json({error:"Take ownership of the client record first"},409);
  if(personal&&vals[6]!==current.highlevel_id)return json({error:"Ask the administrator to change the HighLevel contact link."},403);
  if(data.status!==current.status&&!manualStages.has(data.status))return json({error:"This step requires HighLevel confirmation. Automatic processing is not yet enabled."},400);
  const packageType=data.package_type===undefined?current.package_type:clean(data.package_type,20);if(!['','website','webai','ai'].includes(packageType))return json({error:"Invalid package"},400);
  if(!Number.isInteger(data.updated_at)||data.updated_at!==current.updated_at)return json({error:"The data has changed. Refresh the card and repeat"},409);
  const note=clean(data.note,4000), next=Math.max(now,current.updated_at+1);let stmts=[db.prepare('UPDATE clients SET company=?,contact_name=?,phone=?,email=?,address=?,website=?,highlevel_id=?,status=?,package_type=?,updated_at=?,reserved_until=? WHERE id=? AND owner=? AND reserved_until>? AND updated_at=?').bind(...vals,data.status,packageType,next,now+1800,id,user,now,current.updated_at)];
  const deliveryEvent=current.highlevel_id&&(current.status==='delivered'&&(data.status!=='delivered'||vals[6]!==current.highlevel_id||!['website','webai'].includes(packageType))?'site_delivery_revoked':current.status!=='delivered'&&data.status==='delivered'&&vals[6]===current.highlevel_id&&['website','webai'].includes(packageType)?'site_delivered':null);
  if(deliveryEvent){const event={deal_id:id,contact_id:current.highlevel_id,event:deliveryEvent,occurred_at:new Date(next*1000).toISOString()},hash=await eventFingerprint(event);
   stmts.push(db.prepare("INSERT INTO deal_sync_events(source,event_id,deal_id,contact_id,event,occurred_at,payload_hash,received_at) SELECT 'crm_manual',?,?,?,?,?,?,? WHERE changes()=1").bind(uuid(),id,event.contact_id,event.event,event.occurred_at,hash,now));}
  if(vals[6]!==current.highlevel_id||packageType!==current.package_type){
   // Old observations must be explicitly rebound after the product or contact
   // changes; a later refresh alone cannot validate a previous binding.
   for(const table of ['payment_snapshots','subscription_snapshots','document_snapshots'])stmts.push(db.prepare(`UPDATE ${table} SET revision=revision+1,status='unknown',checked_at=NULL,next_check_at=9007199254740991,lock_until=0,last_error='binding_changed' WHERE deal_id=? AND EXISTS (SELECT 1 FROM clients WHERE id=? AND owner=? AND updated_at=?)`).bind(id,id,user,next));
   if(vals[6]){const event={deal_id:id,contact_id:vals[6],event:'binding_reset',occurred_at:new Date(next*1000).toISOString()},hash=await eventFingerprint(event);
    stmts.push(db.prepare("INSERT INTO deal_sync_events(source,event_id,deal_id,contact_id,event,occurred_at,payload_hash,received_at) SELECT 'crm_binding',?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM clients WHERE id=? AND owner=? AND updated_at=?)").bind(uuid(),id,event.contact_id,event.event,event.occurred_at,hash,now,id,user,next));}
  }
  if(env.CONTACT_SYNC_ENABLED==='true'&&vals[6]!==current.highlevel_id)stmts.push(db.prepare('DELETE FROM contact_sync_snapshots WHERE client_id=? AND EXISTS (SELECT 1 FROM clients WHERE id=? AND owner=? AND updated_at=?)').bind(id,id,user,next));
  if(current.status!==data.status)stmts.push(db.prepare("INSERT INTO client_events(id,client_id,actor,kind,body,created_at) SELECT ?,id,?,'status',?,? FROM clients WHERE id=? AND owner=? AND updated_at=?").bind(uuid(),user,data.status,now,id,user,next));
  if(note)stmts.push(db.prepare("INSERT INTO client_events(id,client_id,actor,kind,body,created_at) SELECT ?,id,?,'note',?,? FROM clients WHERE id=? AND owner=? AND updated_at=?").bind(uuid(),user,note,now,id,user,next));
  const result=await db.batch(stmts);if(!result[0].meta.changes)return json({error:"The card has changed or the operating time has expired. Update it"},409);return json({ok:true});
 }
 return null;
}
