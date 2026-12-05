// When an operator takes a card ("Взять в работу"), the linked HighLevel contact
// is assigned to the HighLevel user whose email equals the operator's Cloudflare
// Access email. Off unless CONTACT_ASSIGN_ENABLED="true".
//
// Before enabling: an assignment can itself trigger HighLevel workflows
// ("Contact Changed" / "Assigned User" triggers). Check the location's
// workflows first, as for tags.
//
// Setting assignedTo to the same user twice is harmless, so a lost response
// can be retried by taking the card again. The result is always re-read from
// HighLevel; a write that cannot be confirmed is reported, never assumed.
const API='https://services.leadconnectorhq.com';
const idOk=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(s);
const headers=token=>({Authorization:'Bearer '+token,Version:'2021-07-28',Accept:'application/json'});

async function readContact(env,contactId,request){
 const r=await request(API+'/contacts/'+encodeURIComponent(contactId),{headers:headers(env.HIGHLEVEL_API_TOKEN),signal:AbortSignal.timeout(8000)});
 if(!r.ok)throw Error('contact_unavailable');
 const contact=(await r.json())?.contact;
 if(!contact||contact.id!==contactId||contact.locationId!==env.HIGHLEVEL_LOCATION_ID)throw Error('contact_outside_location');
 return contact;
}
async function findUser(env,email,request){
 if(env.HIGHLEVEL_USER_MAP){
  let map;try{map=JSON.parse(env.HIGHLEVEL_USER_MAP)}catch{throw Error('users_unavailable')}
  if(!map||typeof map!=='object'||Array.isArray(map))throw Error('users_unavailable');
  if(Object.hasOwn(map,email)){
   if(!idOk(map[email]))throw Error('users_unavailable');
   return {id:map[email]};
  }
 }
 const url=new URL(API+'/users/');url.searchParams.set('locationId',env.HIGHLEVEL_LOCATION_ID);
 const r=await request(url,{headers:headers(env.HIGHLEVEL_API_TOKEN),signal:AbortSignal.timeout(8000)});
 if(!r.ok)throw Error('users_unavailable');
 const users=(await r.json())?.users;if(!Array.isArray(users))throw Error('users_unavailable');
 const matches=users.filter(u=>u&&!u.deleted&&idOk(u.id)&&typeof u.email==='string'&&u.email.trim().toLowerCase()===email);
 if(matches.length===0)throw Error('operator_not_in_highlevel');
 if(matches.length>1)throw Error('ambiguous_highlevel_user');
 return matches[0];
}
export async function assignContactToOperator(env,{contactId,operatorEmail},{request=fetch}={}){
 if(env.CONTACT_ASSIGN_ENABLED!=='true')return {status:'disabled'};
 if(!contactId)return {status:'skipped',reason:'no_contact'};
 const email=String(operatorEmail||'').trim().toLowerCase();
 if(!idOk(contactId)||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return {status:'failed',reason:'invalid_input'};
 if(!env.HIGHLEVEL_API_TOKEN||!env.HIGHLEVEL_WRITE_TOKEN||!idOk(env.HIGHLEVEL_LOCATION_ID))return {status:'failed',reason:'not_configured'};
 const known=new Set(['contact_unavailable','contact_outside_location','users_unavailable','operator_not_in_highlevel','ambiguous_highlevel_user']);
 let user;
 try{
  user=await findUser(env,email,request);
  const before=await readContact(env,contactId,request);
  if(before.assignedTo===user.id)return {status:'already',userId:user.id};
 }catch(e){return {status:'failed',reason:known.has(e?.message)?e.message:'request_failed'}}
 try{
  await request(API+'/contacts/'+encodeURIComponent(contactId),{method:'PUT',headers:{...headers(env.HIGHLEVEL_WRITE_TOKEN),'Content-Type':'application/json'},body:JSON.stringify({assignedTo:user.id}),signal:AbortSignal.timeout(10000)});
 }catch{/* outcome unknown: decided by the re-read below */}
 try{
  const after=await readContact(env,contactId,request);
  return after.assignedTo===user.id?{status:'assigned',userId:user.id}:{status:'failed',reason:'not_confirmed'};
 }catch{return {status:'failed',reason:'not_confirmed'}}
}
export const assignmentMessages={
 assigned:'Контакт назначен вам в HighLevel.',
 already:'Контакт уже назначен вам в HighLevel.',
 operator_not_in_highlevel:'Контакт не назначен: в HighLevel нет пользователя с вашей почтой. Обратитесь к администратору.',
 ambiguous_highlevel_user:'Контакт не назначен: в HighLevel несколько пользователей с вашей почтой. Обратитесь к администратору.',
 not_confirmed:'Не удалось подтвердить назначение в HighLevel. Проверьте контакт; повторное «Взять в работу» безопасно.',
 failed:'Не удалось назначить контакт в HighLevel. Карточка взята в работу; повторите позже.',
};
