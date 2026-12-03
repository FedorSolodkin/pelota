import {evidence} from './deal-evidence.mjs';
import {stages} from './client-stages.mjs';
import {decisionsApi} from './deal-sync/decisions.mjs';
import {projectContact,eventFingerprint} from './deal-sync/store.mjs';
import {dealComplete} from './deal-sync/model.mjs';
import {discoverInvoiceCandidates} from './deal-sync/invoice-discovery.mjs';
import {lookupContactByEmail} from './deal-sync/contact-lookup.mjs';
import {createLinkedContact} from './deal-sync/contact-create.mjs';
import {fetchInvoice,fetchTransaction} from './deal-sync/ghl-read.mjs';
import {verifiedInvoiceEvent} from './deal-sync/invoice-proof.mjs';
import {transactionMatches} from './deal-sync/payment-snapshots.mjs';
import {bindEvidence} from './deal-sync/bindings.mjs';
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'}});
const clean=(v,n)=>String(v??'').trim().slice(0,n);
const uuid=()=>crypto.randomUUID();
const validId=s=>typeof s==='string'&&/^[a-f0-9-]{36}$/.test(s);
const manualStages=new Set(['interested','meeting','demo_ready','demo_done','delivered']);
const fields=['company','contact_name','phone','email','address','website','highlevel_id'];
function values(data){return fields.map((f)=>clean(data[f],f==='address'?500:f==='company'?200:250));}
function validate(vals){if(!vals[0])return 'Укажите название компании';if(vals[6]&&!/^[a-zA-Z0-9_-]{1,100}$/.test(vals[6]))return 'Неверный ID контакта HighLevel';return ''}
export async function clientsApi(req,env,user,data,url,now){
 const db=env.DB, path=url.pathname;
 const decision=await decisionsApi(req,env,user,data,url,now);if(decision)return decision;
 if(req.method==='GET'&&path==='/api/client-evidence-bind-status')return json({enabled:env.EVIDENCE_BINDING_ENABLED==='true'&&user===String(env.OWNER_EMAIL||'').toLowerCase()});
 if(req.method==='POST'&&path==='/api/client-evidence-bind'){
  if(user!==String(env.OWNER_EMAIL||'').toLowerCase())return json({error:'Только владелец может подтверждать привязки'},403);
  if(env.EVIDENCE_BINDING_ENABLED!=='true')return json({error:'Привязка пока недоступна'},503);
  if(!validId(data?.clientId))return json({error:'Некорректная карточка'},400);
  try{return json(await bindEvidence(env,data,now,user));}catch{return json({error:'Не удалось подтвердить привязку. Проверьте карточку, запись HighLevel и существующие привязки.'},409)}
 }
 if(req.method==='GET'&&path==='/api/client-test-paid-invoice-check'){
  if(user!==String(env.OWNER_EMAIL||'').toLowerCase())return json({error:'Недоступно'},403);
  try{
   const invoice=await fetchInvoice(env,'6b0fd6e09ac2380e3afe5f58');
   if(invoice.liveMode!==false||Number(invoice.invoiceNumber)!==2||invoice.status!=='paid'||!/^[-A-Za-z0-9_]{1,100}$/.test(invoice.contactDetails?.id||''))return json({result:'fixture_mismatch'});
   const candidates=await discoverInvoiceCandidates(env,invoice.contactDetails.id,{liveMode:false});
   const matching=candidates.filter(x=>x.invoiceId===invoice._id);
   const ids=matching[0]?.transactionIds||[];let invoice_proof=false,transaction_proof=false;
   if(matching.length===1&&ids.length===1){const binding={invoice_id:invoice._id,transaction_id:ids[0],contact_id:invoice.contactDetails.id,package_type:'website',event:'deposit_paid',amount_cents:19675},scope={locationId:env.HIGHLEVEL_LOCATION_ID,liveMode:false};const tx=await fetchTransaction(env,ids[0]);invoice_proof=Boolean(verifiedInvoiceEvent(invoice,binding,scope));transaction_proof=transactionMatches(tx,binding,scope)}
   return json({result:'checked',matching_invoices:matching.length,transaction_count:ids.length,invoice_proof,transaction_proof});
  }catch{return json({result:'unavailable'},502)}
 }
 if(req.method==='GET'&&path==='/api/client-contact-create-status')return json({enabled:env.CONTACT_CREATE_ENABLED==='true'});
 if(req.method==='POST'&&path==='/api/client-contact-create'){
  if(env.CONTACT_CREATE_ENABLED!=='true')return json({error:'Создание контактов пока недоступно'},503);
  if(!validId(data?.id)||!Number.isInteger(data?.updated_at)||data.confirm!==true)return json({error:'Проверьте карточку и подтвердите создание'},400);
  try{return json(await createLinkedContact(env,{clientId:data.id,user,now,expectedUpdatedAt:data.updated_at}));}
  catch{return json({error:'Не удалось проверить создание. Проверьте карточку и журнал перед повтором.'},503)}
 }
 if(req.method==='GET'&&path==='/api/client-highlevel-lookup'){
  const email=clean(url.searchParams.get('email'),254);
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return json({error:'Укажите корректный email'},400);
  if(!env.HIGHLEVEL_API_TOKEN||!env.HIGHLEVEL_LOCATION_ID)return json({error:'Подключение HighLevel недоступно'},503);
  try{return json(await lookupContactByEmail(env,email))}catch{return json({error:'Не удалось проверить совпадения HighLevel'},502)}
 }
 if(req.method==='GET'&&path==='/api/client-contact-sync'){
  if(env.CONTACT_SYNC_ENABLED!=='true')return json({enabled:false});
  const id=url.searchParams.get('id');if(!validId(id))return json({error:'Некорректный клиент'},400);
  const row=await db.prepare(`SELECT s.state,s.tags_json,s.checked_at,s.last_error FROM clients c LEFT JOIN contact_sync_snapshots s ON s.client_id=c.id AND s.contact_id=c.highlevel_id WHERE c.id=?`).bind(id).first();
  if(!row)return json({error:'Клиент не найден'},404);
  const fresh=row.state==='ready'&&Number.isInteger(row.checked_at)&&row.checked_at<=now&&now-row.checked_at<=1200;
  return json({enabled:true,state:fresh?'ready':row.state==='unavailable'?'unavailable':'pending',checked_at:fresh?row.checked_at:null,tags:fresh?JSON.parse(row.tags_json):[]});
 }
 if(req.method==='GET'&&path==='/api/client-invoice-candidates'){
  if(user!==String(env.OWNER_EMAIL||'').toLowerCase())return json({error:'Только владелец может искать счета'},403);
  const id=url.searchParams.get('id'),mode=url.searchParams.get('mode');
  if(!validId(id)||!['test','live'].includes(mode))return json({error:'Некорректный клиент или режим'},400);
  const client=await db.prepare('SELECT highlevel_id,package_type FROM clients WHERE id=?').bind(id).first();
  if(!client)return json({error:'Клиент не найден'},404);
  if(!client.highlevel_id)return json({error:'Сначала привяжите контакт HighLevel'},409);
  try{
   const candidates=await discoverInvoiceCandidates(env,client.highlevel_id,{liveMode:mode==='live'});
   return json({candidates,mode,notice:'Найденные счета требуют проверки назначения; это не подтверждение оплаты.'});
  }catch(e){const allowed=new Set(['HighLevel discovery unavailable','incomplete HighLevel discovery response','too many records to safely discover']);return json({error:'Не удалось получить полный список счетов и транзакций HighLevel',reason:allowed.has(e?.message)?e.message:'request_failed'},502)}
 }
 if(req.method==='GET'&&path==='/api/client-sync-health'){
  if(user!==String(env.OWNER_EMAIL||'').toLowerCase())return json({error:'Только владелец может просматривать диагностику'},403);
  const id=url.searchParams.get('id');if(!validId(id))return json({error:'Некорректный клиент'},400);
  const client=await db.prepare('SELECT highlevel_id,package_type FROM clients WHERE id=?').bind(id).first();
  if(!client)return json({error:'Клиент не найден'},404);
  const scope=[id,client.highlevel_id,client.package_type],tables=[['website','payment_snapshots'],['ai','subscription_snapshots'],['document','document_snapshots']];
  const entries=await Promise.all(tables.map(async([type,table])=>{
   const result=await db.prepare(`SELECT status,checked_at,last_attempt,last_error,next_check_at FROM ${table} WHERE deal_id=? AND contact_id=? AND package_type=? AND live_mode=1 ORDER BY next_check_at LIMIT 50`).bind(...scope).all();
   return {type,items:result.results};
  }));
  return json({sync_enabled:env.SYNC_SCHEDULER_ENABLED==='true',groups:entries});
 }
 if(req.method==='GET'&&path==='/api/client-deal-streams'){
  const id=url.searchParams.get('id');if(!validId(id))return json({error:'Некорректный клиент'},400);
  const client=await db.prepare('SELECT highlevel_id,package_type FROM clients WHERE id=?').bind(id).first();
  if(!client)return json({error:'Клиент не найден'},404);
  if(!client.highlevel_id)return json({streams:null,reason:'Контакт HighLevel не привязан'});
  const state=await projectContact(db,client.highlevel_id,{dealId:id,packageType:client.package_type,now});
  if(!state)return json({streams:null,reason:'Подтверждённых событий пока нет'});
  const {seen,...streams}=state;
  return json({streams,complete:dealComplete(state,client.package_type)});
 }
 if(req.method==='GET'&&path==='/api/client-stages')return json({stages});
 if(req.method==='GET'&&path==='/api/clients'){
  const search=clean(url.searchParams.get('q'),100), term='%'+search.replace(/[\\%_]/g,'\\$&')+'%';
  const rows=await db.prepare("SELECT id,lead_id,company,contact_name,phone,email,status,owner,reserved_until,updated_at FROM clients WHERE company LIKE ? ESCAPE '\\' OR contact_name LIKE ? ESCAPE '\\' OR phone LIKE ? ESCAPE '\\' OR email LIKE ? ESCAPE '\\' ORDER BY updated_at DESC LIMIT 200").bind(term,term,term,term).all();
  return json({clients:rows.results,limit:200});
 }
 if(req.method==='GET'&&path==='/api/client-candidates'){
  const rows=await db.prepare("SELECT l.id,l.name,l.phone FROM leads l WHERE l.status='connected' AND NOT EXISTS (SELECT 1 FROM clients c WHERE c.lead_id=l.id) ORDER BY l.id DESC LIMIT 200").all();return json({leads:rows.results});
 }
 if(req.method==='GET'&&path==='/api/client-highlevel-search'){
  const query=clean(url.searchParams.get('q'),100);if(query.length<3)return json({error:'Введите не менее трёх символов'},400);
  if(!env.HIGHLEVEL_API_TOKEN||!env.HIGHLEVEL_LOCATION_ID)return json({error:'Подключение HighLevel недоступно'},503);
  try{const response=await fetch('https://services.leadconnectorhq.com/contacts/search',{method:'POST',headers:{Authorization:'Bearer '+env.HIGHLEVEL_API_TOKEN,Version:'2021-07-28','Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({locationId:env.HIGHLEVEL_LOCATION_ID,query,page:1,pageLimit:20}),signal:AbortSignal.timeout(12000)});
   if(!response.ok)return json({error:'Не удалось найти контакты в HighLevel'},502);const payload=await response.json();const contacts=(payload.contacts||[]).filter(c=>c.locationId===env.HIGHLEVEL_LOCATION_ID&&/^[a-zA-Z0-9_-]{1,100}$/.test(c.id||'')).slice(0,20).map(c=>({id:c.id,name:clean(c.contactName||c.name||[c.firstName,c.lastName].filter(Boolean).join(' '),250),company:clean(c.companyName||c.businessName,250),phone:clean(c.phone,100),email:clean(c.email,250)}));return json({contacts});
  }catch{return json({error:'Не удалось связаться с HighLevel'},502)}
 }
 if(req.method==='GET'&&path==='/api/client-highlevel'){
  const id=url.searchParams.get('id');if(!validId(id))return json({error:'Некорректный клиент'},400);
  const c=await db.prepare('SELECT highlevel_id FROM clients WHERE id=?').bind(id).first();if(!c)return json({error:'Клиент не найден'},404);
  if(!c.highlevel_id)return json({error:'Укажите ID контакта HighLevel в карточке'},400);
  if(!env.HIGHLEVEL_API_TOKEN||!env.HIGHLEVEL_LOCATION_ID)return json({error:'Синхронизация HighLevel пока не подключена. Контакт можно открыть по ссылке.'},503);
  try{const base='https://services.leadconnectorhq.com/contacts/'+encodeURIComponent(c.highlevel_id);const headers={Authorization:'Bearer '+env.HIGHLEVEL_API_TOKEN,Version:'2021-07-28',Accept:'application/json'};
   const response=await fetch(base,{headers,signal:AbortSignal.timeout(10000)});if(!response.ok)return json({error:'Не удалось получить контакт HighLevel. Проверьте доступ интеграции.'},502);
   const payload=await response.json(), contact=payload.contact;if(!contact||contact.id!==c.highlevel_id||contact.locationId!==env.HIGHLEVEL_LOCATION_ID)return json({error:'Контакт не найден в рабочем пространстве Peloni'},404);
   const notesResponse=await fetch(base+'/notes',{headers,signal:AbortSignal.timeout(10000)});let notes=[];if(notesResponse.ok){const payload=await notesResponse.json();notes=(payload.notes||[]).slice(0,100).map(n=>({body:clean(n.bodyText||n.body,4000),date:n.dateAdded||''}));}
   return json({evidence:evidence(contact),checked_at:Date.now(),contact:{name:clean(contact.contactName||contact.name||[contact.firstName,contact.lastName].filter(Boolean).join(' '),250),company:clean(contact.companyName,250),phone:clean(contact.phone,100),email:clean(contact.email,250),address:clean([contact.address1,contact.city,contact.state,contact.postalCode].filter(Boolean).join(', '),500),website:clean(contact.website,250),tags:Array.isArray(contact.tags)?contact.tags.slice(0,50).map(x=>clean(x,100)):[]},notes,notes_available:notesResponse.ok});
  }catch{return json({error:'Не удалось связаться с HighLevel. Попробуйте позже.'},502)}
 }
 if(req.method==='GET'&&path==='/api/client'){
  const id=url.searchParams.get('id');if(!validId(id))return json({error:'Некорректный клиент'},400);
  const client=await db.prepare('SELECT * FROM clients WHERE id=?').bind(id).first();if(!client)return json({error:'Клиент не найден'},404);
  const [events,calls]=await Promise.all([db.prepare('SELECT actor,kind,body,created_at FROM client_events WHERE client_id=? ORDER BY created_at DESC, rowid DESC LIMIT 200').bind(id).all(),client.lead_id?db.prepare('SELECT operator,result,note,created_at FROM calls WHERE lead_id=? ORDER BY created_at DESC LIMIT 100').bind(client.lead_id).all():Promise.resolve({results:[]})]);
  return json({client,events:events.results,calls:calls.results,me:user});
 }
 if(req.method!=='POST'||!path.startsWith('/api/client'))return null;
 if(path==='/api/client-create'){
  let lead=null;if(data.lead_id!==undefined){if(!Number.isInteger(data.lead_id))return json({error:'Некорректная компания'},400);lead=await db.prepare('SELECT id,name,phone,address,website FROM leads WHERE id=?').bind(data.lead_id).first();if(!lead)return json({error:'Компания не найдена'},404);const old=await db.prepare('SELECT id FROM clients WHERE lead_id=?').bind(lead.id).first();if(old)return json({id:old.id,existing:true});}
  const vals=values(lead?{company:lead.name,phone:lead.phone,address:lead.address,website:lead.website}:data);const error=validate(vals);if(error)return json({error},400);const packageType=clean(data.package_type,20);if(!['','website','webai','ai'].includes(packageType))return json({error:'Некорректный пакет'},400);const id=uuid();
  try{await db.batch([db.prepare('INSERT INTO clients(id,lead_id,company,contact_name,phone,email,address,website,highlevel_id,status,package_type,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(id,lead?.id??null,...vals,'interested',packageType,now,now),db.prepare('INSERT INTO client_events(id,client_id,actor,kind,body,created_at) VALUES(?,?,?,?,?,?)').bind(uuid(),id,user,'status','interested',now)]);}catch(e){if(lead){const old=await db.prepare('SELECT id FROM clients WHERE lead_id=?').bind(lead.id).first();if(old)return json({id:old.id,existing:true});}throw e}return json({id});
 }
 const id=data.id;if(!validId(id))return json({error:'Некорректный клиент'},400);
 if(path==='/api/client-claim'){
  const client=await db.prepare('UPDATE clients SET owner=?,reserved_until=? WHERE id=? AND (owner IS NULL OR owner=? OR reserved_until IS NULL OR reserved_until<=?) RETURNING id,owner,reserved_until').bind(user,now+1800,id,user,now).first();return client?json({client}):json({error:'Клиент уже находится в работе у другого сотрудника'},409);
 }
 if(path==='/api/client-release'){await db.prepare('UPDATE clients SET owner=NULL,reserved_until=NULL WHERE id=? AND owner=?').bind(id,user).run();return json({ok:true});}
 if(path==='/api/client-update'){
  const vals=values(data);let err=validate(vals);if(err)return json({error:err},400);if(!Object.hasOwn(stages,data.status))return json({error:'Некорректный статус'},400);
  const current=await db.prepare('SELECT status,updated_at,package_type,highlevel_id FROM clients WHERE id=? AND owner=? AND reserved_until>?').bind(id,user,now).first();if(!current)return json({error:'Сначала возьмите клиента в работу'},409);
  if(data.status!==current.status&&!manualStages.has(data.status))return json({error:'Этот этап требует подтверждения HighLevel. Автоматическая обработка ещё не подключена.'},400);
  const packageType=data.package_type===undefined?current.package_type:clean(data.package_type,20);if(!['','website','webai','ai'].includes(packageType))return json({error:'Некорректный пакет'},400);
  if(!Number.isInteger(data.updated_at)||data.updated_at!==current.updated_at)return json({error:'Данные изменились. Обновите карточку и повторите'},409);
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
  const result=await db.batch(stmts);if(!result[0].meta.changes)return json({error:'Карточка изменилась или время работы истекло. Обновите её'},409);return json({ok:true});
 }
 return null;
}
