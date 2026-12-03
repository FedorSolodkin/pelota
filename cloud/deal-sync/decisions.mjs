import {previewAction} from './actions.mjs';
import {eventFingerprint} from './store.mjs';
const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}});
const validId=s=>typeof s==='string'&&/^[a-f0-9-]{36}$/.test(s);
// Each action starts a HighLevel workflow that emails a client, sends a contract
// or an invoice. Enabling decisions is not enough: every action must also be
// approved individually, e.g. GHL_DECISIONS_ALLOWED="website_agreed,webai_agreed".
export function allowedDecisions(env){return new Set(String(env.GHL_DECISIONS_ALLOWED||'').split(',').map(x=>x.trim()).filter(Boolean))}
async function contactFor(env,id){
 const response=await fetch('https://services.leadconnectorhq.com/contacts/'+encodeURIComponent(id),{headers:{Authorization:'Bearer '+env.HIGHLEVEL_API_TOKEN,Version:'2021-07-28',Accept:'application/json'},signal:AbortSignal.timeout(10000)});
 if(!response.ok)throw Error('Не удалось проверить контакт HighLevel');
 const contact=(await response.json()).contact;
 if(!contact||contact.id!==id||contact.locationId!==env.HIGHLEVEL_LOCATION_ID)throw Error('Контакт не найден в рабочем пространстве Peloni');
 return contact;
}
function snapshot(client,contact,action){
 const p=previewAction(client,contact,action);
 return {tag:p.tag,alreadyPresent:p.alreadyPresent,effect:p.effect,recipient:p.recipient,name:[contact.firstName,contact.lastName].map(s=>String(s||'').trim()).join(' '),package:client.package_type,contact_id:contact.id,requiresConfirmation:true};
}
export async function decisionsApi(req,env,user,data,url,now){
 const simulated=env.GHL_DECISIONS_SIMULATED==='true';
 const simulatedContact=contact=>typeof contact.email==='string'&&contact.email.trim().toLowerCase().endsWith('@example.invalid');
 if(req.method==='GET'&&url.pathname==='/api/client-decisions'){
  const id=url.searchParams.get('id');if(!validId(id))return json({error:'Некорректный клиент'},400);
  const rows=await env.DB.prepare('SELECT action,actor,status,created_at,updated_at FROM deal_decisions WHERE client_id=? ORDER BY created_at DESC LIMIT 50').bind(id).all();
  return json({decisions:rows.results,simulated,enabled:env.GHL_DECISIONS_ENABLED==='true',allowed:env.GHL_DECISIONS_ENABLED==='true'?[...allowedDecisions(env)]:[]});
 }
 if(req.method!=='POST'||!['/api/client-decision-preview','/api/client-decision-confirm','/api/client-decision-cancel'].includes(url.pathname))return null;
 if(env.GHL_DECISIONS_ENABLED!=='true')return json({error:'Действия HighLevel временно недоступны: проверка процессов ещё не завершена'},503);
 if(!env.HIGHLEVEL_API_TOKEN||(!simulated&&!env.HIGHLEVEL_WRITE_TOKEN)||!env.HIGHLEVEL_LOCATION_ID)return json({error:'Действия HighLevel не настроены'},503);
 if(url.pathname.endsWith('preview')&&!allowedDecisions(env).has(data?.action))return json({error:'Это действие ещё не согласовано для отправки в HighLevel'},403);
 if(!validId(data?.id))return json({error:'Некорректный клиент'},400);
 const db=env.DB;
 const client=await db.prepare('SELECT * FROM clients WHERE id=? AND owner=? AND reserved_until>?').bind(data.id,user,now).first();
 if(!client)return json({error:'Сначала возьмите клиента в работу'},409);
 if(!client.highlevel_id)return json({error:'Сохраните привязку контакта HighLevel'},400);
 if(url.pathname.endsWith('cancel')){
  if(!validId(data.decision_id))return json({error:'Некорректное подтверждение'},400);
  const result=await db.prepare("UPDATE deal_decisions SET status='expired',updated_at=? WHERE id=? AND client_id=? AND actor=? AND status='pending'").bind(now,data.decision_id,client.id,user).run();
  return result.meta.changes?json({ok:true}):json({error:'Действие уже завершено или недоступно'},409);
 }
 if(url.pathname.endsWith('preview')){
  let p;try{const contact=await contactFor(env,client.highlevel_id);if(simulated&&!simulatedContact(contact))return json({error:'Для имитации нужен тестовый контакт с адресом @example.invalid'},403);p=snapshot(client,contact,data.action)}catch(e){return json({error:e.message||'Не удалось проверить контакт'},400)}
  if(p.alreadyPresent)return json({error:'Эта метка уже есть в HighLevel; повторная отправка не требуется'},409);
  await db.prepare("UPDATE deal_decisions SET status='expired',updated_at=? WHERE contact_id=? AND status='pending' AND expires_at<=?").bind(now,client.highlevel_id,now).run();
  const completed=await db.prepare("SELECT id FROM deal_decisions WHERE contact_id=? AND action=? AND status='done'").bind(client.highlevel_id,data.action).first();
  if(completed)return json({error:'Это действие уже выполнялось. Проверьте историю и HighLevel.'},409);
  const id=crypto.randomUUID();
  try{await db.prepare("INSERT INTO deal_decisions(id,client_id,actor,action,contact_id,client_version,preview,status,created_at,expires_at,updated_at) VALUES(?,?,?,?,?,?,?,'pending',?,?,?)").bind(id,client.id,user,data.action,client.highlevel_id,client.updated_at,JSON.stringify(p),now,now+300,now).run();}catch{return json({error:'Для этого действия уже существует запрос или неизвестный результат. Проверьте историю и HighLevel.'},409)}
  return json({decision_id:id,preview:p,expires_at:now+300});
 }
 if(!validId(data.decision_id))return json({error:'Некорректное подтверждение'},400);
 const decision=await db.prepare("SELECT * FROM deal_decisions WHERE id=? AND client_id=? AND actor=? AND status='pending' AND expires_at>?").bind(data.decision_id,client.id,user,now).first();
 if(!decision)return json({error:'Подтверждение истекло или уже использовано'},409);
 if(decision.client_version!==client.updated_at||decision.contact_id!==client.highlevel_id)return json({error:'Карточка изменилась. Подготовьте новое действие'},409);
 if(!allowedDecisions(env).has(decision.action)){await db.prepare("UPDATE deal_decisions SET status='expired',updated_at=? WHERE id=? AND status='pending'").bind(now,decision.id).run();return json({error:'Это действие больше не согласовано для отправки в HighLevel'},403)}
 let p;try{const contact=await contactFor(env,client.highlevel_id);if(simulated&&!simulatedContact(contact))return json({error:'Для имитации нужен тестовый контакт с адресом @example.invalid'},403);p=snapshot(client,contact,decision.action)}catch(e){return json({error:e.message||'Не удалось проверить контакт'},400)}
 if(JSON.stringify(p)!==decision.preview)return json({error:'Данные контакта изменились. Подготовьте новое действие'},409);
 const claim=await db.prepare("UPDATE deal_decisions SET status='sending',updated_at=? WHERE id=? AND status='pending' AND expires_at>? AND EXISTS (SELECT 1 FROM clients WHERE id=? AND owner=? AND reserved_until>? AND updated_at=? AND highlevel_id=?)").bind(now,decision.id,now,client.id,user,now,decision.client_version,decision.contact_id).run();
 if(!claim.meta.changes)return json({error:'Карточка изменилась или подтверждение уже использовано'},409);
 let response;try{response=simulated?Response.json({tags:[p.tag],tagsAdded:[p.tag]}):await fetch('https://services.leadconnectorhq.com/contacts/'+encodeURIComponent(client.highlevel_id)+'/tags',{method:'POST',headers:{Authorization:'Bearer '+env.HIGHLEVEL_WRITE_TOKEN,Version:'2021-07-28','Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({tags:[p.tag]}),signal:AbortSignal.timeout(12000)});}catch{}
 // A timeout, server error, or ambiguous response must never trigger an automatic retry.
 // `tags` is the final contact state, not evidence that this request added the
 // tag. Another actor may have added it after the preflight check. HighLevel's
 // `tagsAdded` identifies changes made by this request; missing or inconsistent
 // evidence must remain blocked for manual reconciliation.
 let status='uncertain';if(response?.ok){try{const body=await response.json();const hasTag=value=>Array.isArray(value)&&value.every(x=>typeof x==='string')&&value.some(x=>x.trim().toLowerCase()===p.tag);if(hasTag(body.tags)&&hasTag(body.tagsAdded))status='done'}catch{}}
 if(status!=='done'){
  await db.prepare("UPDATE deal_decisions SET status='uncertain',updated_at=? WHERE id=? AND status='sending'").bind(now,decision.id).run();
  return json({error:'Результат отправки неизвестен. Проверьте контакт и процессы HighLevel; повтор заблокирован.'},502);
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
 }catch{return json({error:'Метка могла быть добавлена, но журнал не сохранён. Проверьте HighLevel; повтор заблокирован.'},502)}
 return json({ok:true,simulated,message:simulated
  ?'Тестовое подтверждение сохранено в CRM. HighLevel не изменён.'
  :'Действие передано в HighLevel. Отправку письма или документа проверьте в истории процесса.',tag:p.tag});
}
