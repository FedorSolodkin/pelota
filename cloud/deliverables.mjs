import {notifyCard} from './client-chat.mjs';
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'}});
const validId=s=>typeof s==='string'&&/^[a-f0-9-]{36}$/.test(s);
export async function deliverablesApi(req,env,user,data,url,now){
 if(url.pathname!=='/api/client-deliverables')return null;
 const id=req.method==='GET'?url.searchParams.get('id'):data?.id;if(!validId(id))return json({error:"Invalid card"},400);
 const client=await env.DB.prepare('SELECT id FROM clients WHERE id=?').bind(id).first();if(!client)return json({error:"Card not found"},404);
 if(req.method==='GET'){const rows=await env.DB.prepare('SELECT kind,url,updated_by,updated_at,revision FROM client_deliverables WHERE client_id=?').bind(id).all();return json({items:rows.results,isAdmin:!!env.OWNER_EMAIL&&user===String(env.OWNER_EMAIL).toLowerCase()})}
 if(req.method!=='POST')return json({error:"Not found"},404);
 if(!env.OWNER_EMAIL||user!==String(env.OWNER_EMAIL).toLowerCase())return json({error:"Only an administrator can add links"},403);
 if(!['demo','site'].includes(data.kind)||!Number.isInteger(data.revision)||data.revision<0||typeof data.url!=='string'||data.url.length>2048)return json({error:"Check link and version"},400);
 let link;try{link=new URL(data.url);if(!['http:','https:'].includes(link.protocol)||link.username||link.password)throw Error()}catch{return json({error:"Please provide full http or https link"},400)}
 const stmt=data.revision===0?env.DB.prepare('INSERT OR IGNORE INTO client_deliverables(client_id,kind,url,updated_by,updated_at,revision) VALUES(?,?,?,?,?,1)').bind(id,data.kind,link.href,user,now):env.DB.prepare('UPDATE client_deliverables SET url=?,updated_by=?,updated_at=?,revision=revision+1 WHERE client_id=? AND kind=? AND revision=?').bind(link.href,user,now,id,data.kind,data.revision);
 const result=await stmt.run();if(!result.meta.changes)return json({error:"The link has changed. Update your card."},409);
 let company="client";try{company=(await env.DB.prepare('SELECT company FROM clients WHERE id=?').bind(id).first())?.company||company}catch{}
 await notifyCard(env,{clientId:id,kind:data.kind==='demo'?'demo_updated':'site_updated',actor:user,body:(data.kind==='demo'?(data.revision===0?"Demo added":"Demo updated"):(data.revision===0?"Website added":"Website updated"))+' · '+company,now});
 return json({ok:true,status:data.kind==='demo'?"Demo ready":"Website ready",revision:data.revision+1});
}
