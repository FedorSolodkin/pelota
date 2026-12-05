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
 if(!response.ok)throw Error('Не удалось проверить контакт HighLevel');
 const contact=(await response.json()).contact;
 if(!contact||contact.id!==id||contact.locationId!==env.HIGHLEVEL_LOCATION_ID)throw Error('Контакт не найден в рабочем пространстве Peloni');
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
 if(!/^[a-zA-Z0-9_-]{1,100}$/.test(fieldId))throw Error('Поле ссылки на демо в HighLevel не настроено');
 const link=await env.DB.prepare("SELECT url,revision FROM client_deliverables WHERE client_id=? AND kind='demo'").bind(client.id).first();
 if(!link)throw Error('Сначала добавьте ссылку на готовое демо');
 let parsed;try{parsed=new URL(link.url);if(!['http:','https:'].includes(parsed.protocol)||parsed.username||parsed.password)throw Error()}catch{throw Error('Некорректная ссылка на демо')}
 if(!Array.isArray(contact.customFields))throw Error('Не удалось проверить поле демо в HighLevel');
 const fields=contact.customFields.filter(x=>x?.id===fieldId);
 if(fields.length>1)throw Error('Поле демо в HighLevel неоднозначно');
 const previous=fields[0]?.value??'';
 if(typeof previous!=='string'||previous&&previous!==parsed.href)throw Error('В HighLevel уже указана другая ссылка на демо; проверьте контакт');
 return {...p,demo_url:parsed.href,demo_revision:link.revision,demo_field_id:fieldId,demo_previous:previous};
}
async function checkFinalInvoicePayment(env,client,now){
 let mode;try{mode=dealLiveMode(env,client)?'live':'test'}catch{throw Error('Режим проверки оплаты не настроен')}
 const rows=(await env.DB.prepare('SELECT deal_id,contact_id,package_type,event,amount_cents,live_mode,status,checked_at,last_error FROM payment_snapshots WHERE deal_id=? AND contact_id=?').bind(client.id,client.highlevel_id).all()).results;
 const scope={dealId:client.id,contactId:client.highlevel_id,packageType:client.package_type,now,liveMode:mode==='live'};
 const relevant=rows.filter(r=>r.package_type===client.package_type&&r.live_mode===Number(scope.liveMode)&&r.event!=='ai_paid');
 const evidence=currentPaymentEvidence(relevant,scope);
 if(relevant.some(r=>{const p=currentPaymentEvidence([r],scope);return !p.depositPaid&&!p.finalPaid}))throw Error('Данные об оплате требуют повторной сверки');
 if(evidence.websitePaid||evidence.finalPaid)throw Error('Сайт уже оплачен или остаток уже оплачен: счёт на остаток отправлять нельзя');
 if(!evidence.depositPaid)throw Error('Сначала подтвердите предоплату по счёту и транзакции');
}
const journalEvents={website_agreed:'website_agreed',webai_agreed:'website_agreed',website_approved:'website_approved',ai_continue:'ai_continue_approved',ai_decline:'ai_declined'};
// An uncertain or stuck write blocks every further action for the contact
// (unique index deal_decisions_active). The owner resolves it here after the
// CRM re-reads the contact: the HighLevel workflows start only when the tag is
// added, so a present tag means the action happened and a missing tag means it
// did not. Nothing is sent to HighLevel from this route.
async function resolveDecision(env,user,data,now){
 if(user!==String(env.OWNER_EMAIL||'').toLowerCase())return json({error:'Только владелец может снимать блокировку действия'},403);
 if(!validId(data?.id)||!validId(data?.decision_id))return json({error:'Некорректный запрос'},400);
 if(!env.HIGHLEVEL_API_TOKEN||!env.HIGHLEVEL_LOCATION_ID)return json({error:'Подключение HighLevel недоступно'},503);
 const db=env.DB;
 const decision=await db.prepare("SELECT * FROM deal_decisions WHERE id=? AND client_id=? AND (status='uncertain' OR (status='sending' AND updated_at<=?))").bind(data.decision_id,data.id,now-600).first();
 if(!decision)return json({error:'Нет действия с неизвестным результатом'},409);
 let preview;try{preview=JSON.parse(decision.preview)}catch{return json({error:'Не удалось прочитать сохранённое действие'},409)}
 const tag=String(preview?.tag||'').trim().toLowerCase();if(!tag)return json({error:'Не удалось прочитать сохранённое действие'},409);
 let contact;try{contact=await contactFor(env,decision.contact_id)}catch(e){return json({error:e.message||'Не удалось проверить контакт'},502)}
 if(!Array.isArray(contact.tags)||contact.tags.some(x=>typeof x!=='string'))return json({error:'Не удалось проверить метки HighLevel'},502);
 const present=contact.tags.some(x=>x.trim().toLowerCase()===tag);
 const already=await db.prepare("SELECT id FROM deal_decisions WHERE contact_id=? AND action=? AND status='done'").bind(decision.contact_id,decision.action).first();
 const outcome=present&&!already?'done':'expired';
 const stmts=[db.prepare("UPDATE deal_decisions SET status=?,updated_at=? WHERE id=? AND status=?").bind(outcome,now,decision.id,decision.status)];
 const eventType=journalEvents[decision.action];
 if(outcome==='done'&&eventType){const event={deal_id:decision.client_id,contact_id:decision.contact_id,event:eventType,occurred_at:new Date(now*1000).toISOString()},hash=await eventFingerprint(event);
  stmts.push(db.prepare("INSERT INTO deal_sync_events(source,event_id,deal_id,contact_id,event,occurred_at,payload_hash,received_at) SELECT 'crm_decision',?,?,?,?,?,?,? WHERE changes()=1").bind(decision.id,event.deal_id,event.contact_id,event.event,event.occurred_at,hash,now));}
 stmts.push(db.prepare("INSERT INTO client_events(id,client_id,actor,kind,body,created_at) SELECT ?,?,?,'decision_resolved',?,? WHERE changes()=1").bind(crypto.randomUUID(),decision.client_id,user,`${decision.action}: ${present?'метка найдена в HighLevel':'метки нет в HighLevel'} → ${outcome==='done'?'выполнено':'снято без отправки'}`,now));
 const saved=await db.batch(stmts);
 if(saved[0].meta.changes!==1)return json({error:'Действие уже изменилось. Обновите карточку'},409);
 return json({ok:true,outcome,tag_present:present,message:outcome==='done'?'Метка есть в HighLevel: действие отмечено выполненным, блокировка снята.':'Метки нет в HighLevel: действие снято без отправки, блокировка снята. Проверьте историю процесса перед повтором.'});
}
export async function decisionsApi(req,env,user,data,url,now){
 const simulated=env.GHL_DECISIONS_SIMULATED==='true';
 const simulatedContact=contact=>typeof contact.email==='string'&&contact.email.trim().toLowerCase().endsWith('@example.invalid');
 if(req.method==='GET'&&url.pathname==='/api/client-decisions'){
  const id=url.searchParams.get('id');if(!validId(id))return json({error:'Некорректный клиент'},400);
  const rows=await env.DB.prepare('SELECT id,action,actor,status,created_at,updated_at FROM deal_decisions WHERE client_id=? ORDER BY created_at DESC LIMIT 50').bind(id).all();
  return json({decisions:rows.results,simulated,enabled:env.GHL_DECISIONS_ENABLED==='true',allowed:env.GHL_DECISIONS_ENABLED==='true'?[...allowedDecisions(env)]:[]});
 }
 if(req.method!=='POST'||!['/api/client-decision-preview','/api/client-decision-confirm','/api/client-decision-cancel','/api/client-decision-resolve'].includes(url.pathname))return null;
 if(url.pathname==='/api/client-decision-resolve')return resolveDecision(env,user,data,now);
 if(env.GHL_DECISIONS_ENABLED!=='true')return json({error:'Действия HighLevel временно недоступны: проверка процессов ещё не завершена'},503);
 if(!env.HIGHLEVEL_API_TOKEN||(!simulated&&!env.HIGHLEVEL_WRITE_TOKEN)||!env.HIGHLEVEL_LOCATION_ID)return json({error:'Действия HighLevel не настроены'},503);
 if(url.pathname.endsWith('preview')&&!allowedDecisions(env).has(data?.action))return json({error:'Это действие ещё не согласовано для отправки в HighLevel'},403);
 if(!validId(data?.id))return json({error:'Некорректный клиент'},400);
 const db=env.DB;
 const client=await db.prepare('SELECT * FROM clients WHERE id=? AND owner=? AND reserved_until>?').bind(data.id,user,now).first();
 if(!client)return json({error:'Сначала возьмите клиента в работу'},409);
 if(Number(client.test_deal)===1&&env.TEST_DEALS_ENABLED!=='true')return json({error:'Test deal actions are disabled'},403);
 if(!client.highlevel_id)return json({error:'Сохраните привязку контакта HighLevel'},400);
 if(url.pathname.endsWith('cancel')){
  if(!validId(data.decision_id))return json({error:'Некорректное подтверждение'},400);
  const result=await db.prepare("UPDATE deal_decisions SET status='expired',updated_at=? WHERE id=? AND client_id=? AND actor=? AND status='pending'").bind(now,data.decision_id,client.id,user).run();
  return result.meta.changes?json({ok:true}):json({error:'Действие уже завершено или недоступно'},409);
 }
 if(url.pathname.endsWith('preview')){
  if(data.action==='website_approved'){try{await checkFinalInvoicePayment(env,client,now)}catch(e){return json({error:e.message||'Не удалось проверить оплату'},409)}}
  let p;try{const contact=await contactFor(env,client.highlevel_id);if(simulated&&!simulatedContact(contact))return json({error:'Для имитации нужен тестовый контакт с адресом @example.invalid'},403);p=await decisionSnapshot(env,client,contact,data.action)}catch(e){return json({error:e.message||'Не удалось проверить контакт'},400)}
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
 if(decision.action==='website_approved'){try{await checkFinalInvoicePayment(env,client,now)}catch(e){return json({error:e.message||'Не удалось проверить оплату'},409)}}
 let p;try{const contact=await contactFor(env,client.highlevel_id);if(simulated&&!simulatedContact(contact))return json({error:'Для имитации нужен тестовый контакт с адресом @example.invalid'},403);p=await decisionSnapshot(env,client,contact,decision.action)}catch(e){return json({error:e.message||'Не удалось проверить контакт'},400)}
 if(JSON.stringify(p)!==decision.preview)return json({error:'Данные контакта изменились. Подготовьте новое действие'},409);
 const claim=await db.prepare("UPDATE deal_decisions SET status='sending',updated_at=? WHERE id=? AND status='pending' AND expires_at>? AND EXISTS (SELECT 1 FROM clients WHERE id=? AND owner=? AND reserved_until>? AND updated_at=? AND highlevel_id=?)").bind(now,decision.id,now,client.id,user,now,decision.client_version,decision.contact_id).run();
 if(!claim.meta.changes)return json({error:'Карточка изменилась или подтверждение уже использовано'},409);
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
   return json({error:'Не удалось подтвердить ссылку в HighLevel. Письмо не запущено; проверьте контакт перед повтором.'},502);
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
