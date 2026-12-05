import {notifyCard} from './client-chat.mjs';
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'}});
const validId=s=>typeof s==='string'&&/^[a-f0-9-]{36}$/.test(s);
export async function deliverablesApi(req,env,user,data,url,now){
 if(url.pathname!=='/api/client-deliverables')return null;
 const id=req.method==='GET'?url.searchParams.get('id'):data?.id;if(!validId(id))return json({error:'Некорректная карточка'},400);
 const client=await env.DB.prepare('SELECT id FROM clients WHERE id=?').bind(id).first();if(!client)return json({error:'Карточка не найдена'},404);
 if(req.method==='GET'){const rows=await env.DB.prepare('SELECT kind,url,updated_by,updated_at,revision FROM client_deliverables WHERE client_id=?').bind(id).all();return json({items:rows.results,isAdmin:!!env.OWNER_EMAIL&&user===String(env.OWNER_EMAIL).toLowerCase()})}
 if(req.method!=='POST')return json({error:'Не найдено'},404);
 if(!env.OWNER_EMAIL||user!==String(env.OWNER_EMAIL).toLowerCase())return json({error:'Только администратор может добавлять ссылки'},403);
 if(!['demo','site'].includes(data.kind)||!Number.isInteger(data.revision)||data.revision<0||typeof data.url!=='string'||data.url.length>2048)return json({error:'Проверьте ссылку и версию'},400);
 let link;try{link=new URL(data.url);if(!['http:','https:'].includes(link.protocol)||link.username||link.password)throw Error()}catch{return json({error:'Укажите полную ссылку http или https'},400)}
 const stmt=data.revision===0?env.DB.prepare('INSERT OR IGNORE INTO client_deliverables(client_id,kind,url,updated_by,updated_at,revision) VALUES(?,?,?,?,?,1)').bind(id,data.kind,link.href,user,now):env.DB.prepare('UPDATE client_deliverables SET url=?,updated_by=?,updated_at=?,revision=revision+1 WHERE client_id=? AND kind=? AND revision=?').bind(link.href,user,now,id,data.kind,data.revision);
 const result=await stmt.run();if(!result.meta.changes)return json({error:'Ссылка изменилась. Обновите карточку.'},409);
 let company='клиент';try{company=(await env.DB.prepare('SELECT company FROM clients WHERE id=?').bind(id).first())?.company||company}catch{}
 await notifyCard(env,{clientId:id,kind:data.kind==='demo'?'demo_updated':'site_updated',actor:user,body:(data.kind==='demo'?(data.revision===0?'Добавлено демо':'Обновлено демо'):(data.revision===0?'Добавлен сайт':'Обновлён сайт'))+' · '+company,now});
 return json({ok:true,status:data.kind==='demo'?'Демо готово':'Сайт готов',revision:data.revision+1});
}
