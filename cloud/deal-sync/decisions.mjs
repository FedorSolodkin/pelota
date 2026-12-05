import {previewAction} from './actions.mjs';
import {eventFingerprint} from './store.mjs';
import {currentPaymentEvidence} from './payment-snapshots.mjs';
import {dealLiveMode} from './evidence-mode.mjs';
const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}});
const validId=s=>typeof s==='string'&&/^[a-f0-9-]{36}$/.test(s);
// Each action starts a HighLevel workflow that emails a client, sends a contract
// or an invoice. Enabling decisions is not enough: every action must also be
// approved individually, e.g. GHL_DECISIONS_ALLOWED="website_agreed,webai_agreed".
export function allowedDecisions(env){return new Set(String(env.GHL_DECISIONS_ALLOWED||'').split(',').map(x=>x.trim()).filter(Boolean))}
async function contactFor(env,id){
 const response=await fetch('https://services.leadconnectorhq.com/contacts/'+encodeURIComponent(id),{headers:{Authorization:'Bearer '+env.HIGHLEVEL_API_TOKEN,Version:'2021-07-28',Accept:'application/json'},signal:AbortSignal.timeout(10000)});
 if(!response.ok)throw Error("Failed to check HighLevel contact");
 const contact=(await response.json()).contact;
 if(!contact||contact.id!==id||contact.locationId!==env.HIGHLEVEL_LOCATION_ID)throw Error("Contact not found in Peloni workspace");
 return contact;
}
function snapshot(client,contact,action){
 const p=previewAction(client,contact,action);
 return {tag:p.tag,alreadyPresent:p.alreadyPresent,effect:p.effect,recipient:p.recipient,name:[contact.firstName,contact.lastName].map(s=>String(s||'').trim()).join(' '),package:client.package_type,contact_id:contact.id,requiresConfirmation:true};
}
async function decisionSnapshot(env,client,contact,action){
 const p=snapshot(client,contact,action);
 if(action!=='demo_ready')return p;
 const fieldId=String(env.HIGHLEVEL_DEMO_URL_FIELD_ID||'').trim();
 if(!/^[a-zA-Z0-9_-]{1,100}$/.test(fieldId))throw Error("HighLevel demo link field not configured");
 const link=await env.DB.prepare("SELECT url,revision FROM client_deliverables WHERE client_id=? AND kind='demo'").bind(client.id).first();
 if(!link)throw Error("First add a link to the finished demo");
 let parsed;try{parsed=new URL(link.url);if(!['http:','https:'].includes(parsed.protocol)||parsed.username||parsed.password)throw Error()}catch{throw Error("Invalid demo link")}
 if(!Array.isArray(contact.customFields))throw Error("Failed to validate demo field in HighLevel");
 const fields=contact.customFields.filter(x=>x?.id===fieldId);
 if(fields.length>1)throw Error("Demo field in HighLevel is ambiguous");
 const previous=fields[0]?.value??'';
 if(typeof previous!=='string'||previous&&previous!==parsed.href)throw Error("HighLevel already has another link to the demo; check contact");
 return {...p,demo_url:parsed.href,demo_revision:link.revision,demo_field_id:fieldId,demo_previous:previous};
}
async function checkFinalInvoicePayment(env,client,now){
 let mode;try{mode=dealLiveMode(env,client)?'live':'test'}catch{throw Error("Payment verification mode is not configured")}
 const rows=(await env.DB.prepare('SELECT deal_id,contact_id,package_type,event,amount_cents,live_mode,status,checked_at,last_error FROM payment_snapshots WHERE deal_id=? AND contact_id=?').bind(client.id,client.highlevel_id).all()).results;
 const scope={dealId:client.id,contactId:client.highlevel_id,packageType:client.package_type,now,liveMode:mode==='live'};
 const relevant=rows.filter(r=>r.package_type===client.package_type&&r.live_mode===Number(scope.liveMode)&&r.event!=='ai_paid');
 const evidence=currentPaymentEvidence(relevant,scope);
 if(relevant.some(r=>{const p=currentPaymentEvidence([r],scope);return !p.depositPaid&&!p.finalPaid}))throw Error("Payment information requires re-verification");
 if(evidence.websitePaid||evidence.finalPaid)throw Error("The website or its remaining balance has already been paid. You cannot send another final invoice.");
 if(!evidence.depositPaid)throw Error("Verify the deposit against the invoice and transaction first.");
}
const journalEvents={website_agreed:'website_agreed',webai_agreed:'website_agreed',website_approved:'website_approved',ai_continue:'ai_continue_approved',ai_decline:'ai_declined'};
// An uncertain or stuck write blocks every further action for the contact
// (unique index deal_decisions_active). The owner resolves it here after the
// CRM re-reads the contact: the HighLevel workflows start only when the tag is
// added, so a present tag means the action happened and a missing tag means it
// did not. Nothing is sent to HighLevel from this route.
async function resolveDecision(env,user,data,now){
 if(user!==String(env.OWNER_EMAIL||'').toLowerCase())return json({error:"Only the owner can unblock an action"},403);
 if(!validId(data?.id)||!validId(data?.decision_id))return json({error:"Invalid request"},400);
 if(!env.HIGHLEVEL_API_TOKEN||!env.HIGHLEVEL_LOCATION_ID)return json({error:"HighLevel connection not available"},503);
 const db=env.DB;
 const decision=await db.prepare("SELECT * FROM deal_decisions WHERE id=? AND client_id=? AND (status='uncertain' OR (status='sending' AND updated_at<=?))").bind(data.decision_id,data.id,now-600).first();
 if(!decision)return json({error:"No action with unknown result"},409);
 let preview;try{preview=JSON.parse(decision.preview)}catch{return json({error:"Failed to read saved action"},409)}
 const tag=String(preview?.tag||'').trim().toLowerCase();if(!tag)return json({error:"Failed to read saved action"},409);
 let contact;try{contact=await contactFor(env,decision.contact_id)}catch(e){return json({error:e.message||"Failed to verify contact"},502)}
 if(!Array.isArray(contact.tags)||contact.tags.some(x=>typeof x!=='string'))return json({error:"Failed to check HighLevel labels"},502);
 const present=contact.tags.some(x=>x.trim().toLowerCase()===tag);
 const already=await db.prepare("SELECT id FROM deal_decisions WHERE contact_id=? AND action=? AND status='done'").bind(decision.contact_id,decision.action).first();
 const outcome=present&&!already?'done':'expired';
 const stmts=[db.prepare("UPDATE deal_decisions SET status=?,updated_at=? WHERE id=? AND status=?").bind(outcome,now,decision.id,decision.status)];
 const eventType=journalEvents[decision.action];
 if(outcome==='done'&&eventType){const event={deal_id:decision.client_id,contact_id:decision.contact_id,event:eventType,occurred_at:new Date(now*1000).toISOString()},hash=await eventFingerprint(event);
  stmts.push(db.prepare("INSERT INTO deal_sync_events(source,event_id,deal_id,contact_id,event,occurred_at,payload_hash,received_at) SELECT 'crm_decision',?,?,?,?,?,?,? WHERE changes()=1").bind(decision.id,event.deal_id,event.contact_id,event.event,event.occurred_at,hash,now));}
 stmts.push(db.prepare("INSERT INTO client_events(id,client_id,actor,kind,body,created_at) SELECT ?,?,?,'decision_resolved',?,? WHERE changes()=1").bind(crypto.randomUUID(),decision.client_id,user,`${decision.action}: ${present?"label found in HighLevel":"no tag in HighLevel"} → ${outcome==='done'?"completed":"taken without sending"}`,now));
 const saved=await db.batch(stmts);
 if(saved[0].meta.changes!==1)return json({error:"The action has already changed. Update card"},409);
 return json({ok:true,outcome,tag_present:present,message:outcome==='done'?"The label is in HighLevel: the action is marked completed, the blocking is removed.":"There is no label in HighLevel: the action was canceled without sending, the blocking was removed. Check the process history before retrying."});
}
export async function decisionsApi(req,env,user,data,url,now){
 const simulated=env.GHL_DECISIONS_SIMULATED==='true';
 const simulatedContact=contact=>typeof contact.email==='string'&&contact.email.trim().toLowerCase().endsWith('@example.invalid');
 if(req.method==='GET'&&url.pathname==='/api/client-decisions'){
  const id=url.searchParams.get('id');if(!validId(id))return json({error:"Incorrect client"},400);
  const rows=await env.DB.prepare('SELECT id,action,actor,status,created_at,updated_at FROM deal_decisions WHERE client_id=? ORDER BY created_at DESC LIMIT 50').bind(id).all();
  return json({decisions:rows.results,simulated,enabled:env.GHL_DECISIONS_ENABLED==='true',allowed:env.GHL_DECISIONS_ENABLED==='true'?[...allowedDecisions(env)]:[]});
 }
 if(req.method!=='POST'||!['/api/client-decision-preview','/api/client-decision-confirm','/api/client-decision-cancel','/api/client-decision-resolve'].includes(url.pathname))return null;
 if(url.pathname==='/api/client-decision-resolve')return resolveDecision(env,user,data,now);
 if(env.GHL_DECISIONS_ENABLED!=='true')return json({error:"HighLevel actions are temporarily unavailable: process checking is not yet completed"},503);
 if(!env.HIGHLEVEL_API_TOKEN||(!simulated&&!env.HIGHLEVEL_WRITE_TOKEN)||!env.HIGHLEVEL_LOCATION_ID)return json({error:"HighLevel actions not configured"},503);
 if(url.pathname.endsWith('preview')&&!allowedDecisions(env).has(data?.action))return json({error:"This action has not yet been agreed to be sent to HighLevel"},403);
 if(!validId(data?.id))return json({error:"Incorrect client"},400);
 const db=env.DB;
 const client=await db.prepare('SELECT * FROM clients WHERE id=? AND owner=? AND reserved_until>?').bind(data.id,user,now).first();
 if(!client)return json({error:"Take ownership of the client record first"},409);
 if(Number(client.test_deal)===1&&env.TEST_DEALS_ENABLED!=='true')return json({error:'Test deal actions are disabled'},403);
 if(!client.highlevel_id)return json({error:"Save contact binding HighLevel"},400);
 if(url.pathname.endsWith('cancel')){
  if(!validId(data.decision_id))return json({error:"Incorrect confirmation"},400);
  const result=await db.prepare("UPDATE deal_decisions SET status='expired',updated_at=? WHERE id=? AND client_id=? AND actor=? AND status='pending'").bind(now,data.decision_id,client.id,user).run();
  return result.meta.changes?json({ok:true}):json({error:"Action already completed or unavailable"},409);
 }
 if(url.pathname.endsWith('preview')){
  if(data.action==='website_approved'){try{await checkFinalInvoicePayment(env,client,now)}catch(e){return json({error:e.message||"Failed to verify payment"},409)}}
  let p;try{const contact=await contactFor(env,client.highlevel_id);if(simulated&&!simulatedContact(contact))return json({error:"To simulate, you need a test contact with the address @example.invalid"},403);p=await decisionSnapshot(env,client,contact,data.action)}catch(e){return json({error:e.message||"Failed to verify contact"},400)}
  if(p.alreadyPresent)return json({error:"This label is already in HighLevel; no resubmission required"},409);
  await db.prepare("UPDATE deal_decisions SET status='expired',updated_at=? WHERE contact_id=? AND status='pending' AND expires_at<=?").bind(now,client.highlevel_id,now).run();
  const completed=await db.prepare("SELECT id FROM deal_decisions WHERE contact_id=? AND action=? AND status='done'").bind(client.highlevel_id,data.action).first();
  if(completed)return json({error:"This action has already been performed. Check history and HighLevel."},409);
  const id=crypto.randomUUID();
  try{await db.prepare("INSERT INTO deal_decisions(id,client_id,actor,action,contact_id,client_version,preview,status,created_at,expires_at,updated_at) VALUES(?,?,?,?,?,?,?,'pending',?,?,?)").bind(id,client.id,user,data.action,client.highlevel_id,client.updated_at,JSON.stringify(p),now,now+300,now).run();}catch{return json({error:"There is already a request or unknown result for this action. Check history and HighLevel."},409)}
  return json({decision_id:id,preview:p,expires_at:now+300});
 }
 if(!validId(data.decision_id))return json({error:"Incorrect confirmation"},400);
 const decision=await db.prepare("SELECT * FROM deal_decisions WHERE id=? AND client_id=? AND actor=? AND status='pending' AND expires_at>?").bind(data.decision_id,client.id,user,now).first();
 if(!decision)return json({error:"Confirmation expired or already used"},409);
 if(decision.client_version!==client.updated_at||decision.contact_id!==client.highlevel_id)return json({error:"The card has changed. Prepare a new action"},409);
 if(!allowedDecisions(env).has(decision.action)){await db.prepare("UPDATE deal_decisions SET status='expired',updated_at=? WHERE id=? AND status='pending'").bind(now,decision.id).run();return json({error:"This action is no longer approved to be sent to HighLevel"},403)}
 if(decision.action==='website_approved'){try{await checkFinalInvoicePayment(env,client,now)}catch(e){return json({error:e.message||"Failed to verify payment"},409)}}
 let p;try{const contact=await contactFor(env,client.highlevel_id);if(simulated&&!simulatedContact(contact))return json({error:"To simulate, you need a test contact with the address @example.invalid"},403);p=await decisionSnapshot(env,client,contact,decision.action)}catch(e){return json({error:e.message||"Failed to verify contact"},400)}
 if(JSON.stringify(p)!==decision.preview)return json({error:"The contact details have changed. Prepare a new action"},409);
 const claim=await db.prepare("UPDATE deal_decisions SET status='sending',updated_at=? WHERE id=? AND status='pending' AND expires_at>? AND EXISTS (SELECT 1 FROM clients WHERE id=? AND owner=? AND reserved_until>? AND updated_at=? AND highlevel_id=?)").bind(now,decision.id,now,client.id,user,now,decision.client_version,decision.contact_id).run();
 if(!claim.meta.changes)return json({error:"The card has changed or the confirmation has already been used"},409);
 if(decision.action==='demo_ready'&&!simulated){
  // Never send the trigger unless the exact link has been written and read back.
  // Any timeout or uncertain write remains blocked for manual reconciliation.
  try{
   const current=await env.DB.prepare("SELECT url,revision FROM client_deliverables WHERE client_id=? AND kind='demo'").bind(client.id).first();
   if(!current||current.url!==p.demo_url||current.revision!==p.demo_revision)throw Error('link changed');
   if(p.demo_previous!==p.demo_url){
    const updated=await fetch('https://services.leadconnectorhq.com/contacts/'+encodeURIComponent(client.highlevel_id),{method:'PUT',headers:{Authorization:'Bearer '+env.HIGHLEVEL_WRITE_TOKEN,Version:'2021-07-28','Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({customFields:[{id:p.demo_field_id,field_value:p.demo_url}]}),signal:AbortSignal.timeout(12000)});
    if(!updated.ok)throw Error('update failed');
   }
   const checked=await contactFor(env,client.highlevel_id),after=await decisionSnapshot(env,client,checked,decision.action);
   if(after.demo_previous!==p.demo_url||after.demo_url!==p.demo_url||after.demo_revision!==p.demo_revision||after.recipient!==p.recipient||after.name!==p.name||after.alreadyPresent)throw Error('verification failed');
  }catch{
   await db.prepare("UPDATE deal_decisions SET status='uncertain',updated_at=? WHERE id=? AND status='sending'").bind(now,decision.id).run();
   return json({error:"Failed to validate link in HighLevel. The letter has not been launched; check the contact before repeating."},502);
  }
 }
 let response;try{response=simulated?Response.json({tags:[p.tag],tagsAdded:[p.tag]}):await fetch('https://services.leadconnectorhq.com/contacts/'+encodeURIComponent(client.highlevel_id)+'/tags',{method:'POST',headers:{Authorization:'Bearer '+env.HIGHLEVEL_WRITE_TOKEN,Version:'2021-07-28','Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({tags:[p.tag]}),signal:AbortSignal.timeout(12000)});}catch{}
 // A timeout, server error, or ambiguous response must never trigger an automatic retry.
 // `tags` is the final contact state, not evidence that this request added the
 // tag. Another actor may have added it after the preflight check. HighLevel's
 // `tagsAdded` identifies changes made by this request; missing or inconsistent
 // evidence must remain blocked for manual reconciliation.
 let status='uncertain';if(response?.ok){try{const body=await response.json();const hasTag=value=>Array.isArray(value)&&value.every(x=>typeof x==='string')&&value.some(x=>x.trim().toLowerCase()===p.tag);if(hasTag(body.tags)&&hasTag(body.tagsAdded))status='done'}catch{}}
 if(status!=='done'){
  await db.prepare("UPDATE deal_decisions SET status='uncertain',updated_at=? WHERE id=? AND status='sending'").bind(now,decision.id).run();
  return json({error:"The sending result is unknown. Check contact and HighLevel processes; replay blocked."},502);
 }
 const events={website_agreed:'website_agreed',webai_agreed:'website_agreed',website_approved:'website_approved',ai_continue:'ai_continue_approved',ai_decline:'ai_declined'};
 const eventType=events[decision.action];
 try{
  if(eventType){
   const event={deal_id:client.id,contact_id:decision.contact_id,event:eventType,occurred_at:new Date(now*1000).toISOString()},hash=await eventFingerprint(event);
   const saved=await db.batch([
    db.prepare("UPDATE deal_decisions SET status='done',updated_at=? WHERE id=? AND status='sending'").bind(now,decision.id),
    db.prepare("INSERT INTO deal_sync_events(source,event_id,deal_id,contact_id,event,occurred_at,payload_hash,received_at) SELECT 'crm_decision',?,?,?,?,?,?,? WHERE changes()=1").bind(decision.id,event.deal_id,event.contact_id,event.event,event.occurred_at,hash,now)
   ]);
   if(saved[0].meta.changes!==1||saved[1].meta.changes!==1)throw Error('journal not saved');
  }else await db.prepare("UPDATE deal_decisions SET status='done',updated_at=? WHERE id=? AND status='sending'").bind(now,decision.id).run();
 }catch{return json({error:"The tag may have been added, but the log was not saved. Check HighLevel; replay blocked."},502)}
 return json({ok:true,simulated,message:simulated
  ?"The test confirmation is saved in CRM. HighLevel has not been changed."
  :"Action passed to HighLevel. Check the sending of the letter or document in the process history.",tag:p.tag});
}
