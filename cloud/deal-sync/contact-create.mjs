import {lookupContactByEmail} from './contact-lookup.mjs';
import {eventFingerprint} from './store.mjs';
import {assignContactToOperator,assignmentMessages} from './contact-assign.mjs';
const validId=s=>typeof s==='string'&&/^[a-f0-9-]{36}$/.test(s);
const validContactId=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(s);
export async function createLinkedContact(env,{clientId,user,now,expectedUpdatedAt},{request=fetch,clock=()=>Math.floor(Date.now()/1000)}={}){
 if(!validId(clientId)||typeof user!=='string'||!Number.isInteger(now)||!env.HIGHLEVEL_API_TOKEN||!env.HIGHLEVEL_WRITE_TOKEN||!validContactId(env.HIGHLEVEL_LOCATION_ID))throw Error('Invalid settings');
 const db=env.DB;
 const client=await db.prepare('SELECT * FROM clients WHERE id=? AND owner=? AND reserved_until>?').bind(clientId,user,now).first();
 if(!client)return {status:'not_owned'};
 if(expectedUpdatedAt!==undefined&&client.updated_at!==expectedUpdatedAt)return {status:'changed'};
 const email=String(client.email||'').trim().toLowerCase();
 if(client.highlevel_id)return {status:'already_linked'};
 if(email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return {status:'invalid_email'};
 const lookup=await lookupContactByEmail(env,email,{request});
 if(lookup.status!=='not_found')return {status:lookup.status==='candidate'?'existing_contact':'ambiguous'};
 const id=crypto.randomUUID();
 try{
  const claimTime=clock();
  const claim=await db.prepare("INSERT INTO contact_creation_attempts(id,client_id,email_key,actor,status,created_at,updated_at) SELECT ?,?,?,?,'sending',?,? WHERE EXISTS (SELECT 1 FROM clients WHERE id=? AND owner=? AND reserved_until>? AND updated_at=? AND highlevel_id='' AND lower(trim(email))=?)").bind(id,clientId,email,user,claimTime,claimTime,clientId,user,claimTime,client.updated_at,email).run();
  if(claim.meta.changes!==1)return {status:'changed'};
 }catch{return {status:'blocked'}}
 let contact;
 try{
  const body={locationId:env.HIGHLEVEL_LOCATION_ID,email,name:String(client.contact_name||'').trim().slice(0,250),companyName:String(client.company||'').trim().slice(0,200)};
  const response=await request('https://services.leadconnectorhq.com/contacts/',{method:'POST',headers:{Authorization:'Bearer '+env.HIGHLEVEL_WRITE_TOKEN,Version:'v3','Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(12000)});
  if(!response.ok)throw Error('Creation uncertain');
  contact=(await response.json()).contact;
  if(!validContactId(contact?.id)||contact.locationId!==env.HIGHLEVEL_LOCATION_ID||String(contact.email||'').trim().toLowerCase()!==email)throw Error('Invalid creation response');
  const completedAt=clock(),updatedAt=Math.max(completedAt,client.updated_at+1),event={deal_id:clientId,contact_id:contact.id,event:'binding_reset',occurred_at:new Date(updatedAt*1000).toISOString()},hash=await eventFingerprint(event);
  const update=await db.batch([
   db.prepare("UPDATE clients SET highlevel_id=?,updated_at=? WHERE id=? AND owner=? AND reserved_until>? AND updated_at=? AND highlevel_id='' AND lower(trim(email))=?").bind(contact.id,updatedAt,clientId,user,completedAt,client.updated_at,email),
   db.prepare("INSERT INTO deal_sync_events(source,event_id,deal_id,contact_id,event,occurred_at,payload_hash,received_at) SELECT 'crm_binding',?,?,?,?,?,?,? WHERE changes()=1").bind(id,clientId,contact.id,event.event,event.occurred_at,hash,now),
   db.prepare("UPDATE contact_creation_attempts SET status='done',contact_id=?,updated_at=? WHERE id=? AND status='sending' AND changes()=1").bind(contact.id,now,id)
  ]);
  if(update.every(r=>r.meta.changes===1)){
   // A HighLevel user limited to assigned contacts cannot even open a new,
   // unassigned contact ("Contact not found"), so assign it to its creator at
   // once. The contact stays created and linked even if this step fails.
   let assignment;try{assignment=await assignContactToOperator(env,{contactId:contact.id,operatorEmail:user},{request})}catch{assignment={status:'failed',reason:'request_failed'}}
   const message=assignment.status==='failed'?assignmentMessages[assignment.reason]||assignmentMessages.failed:assignmentMessages[assignment.status]||'';
   return {status:'created',contact_id:contact.id,assignment:{status:assignment.status,reason:assignment.reason||null,message}};
  }
 }catch{}
 await db.prepare("UPDATE contact_creation_attempts SET status='uncertain',updated_at=? WHERE id=? AND status='sending'").bind(now,id).run();
 return {status:'uncertain'};
}
