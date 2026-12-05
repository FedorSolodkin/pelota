import {canAccessClientRoute,scoped} from './client-access.mjs';
import {deliverablesApi} from './deliverables.mjs';
import {chatApi} from './client-chat.mjs';
import {analyticsApi} from './analytics.mjs';
import {clientsApi} from './clients-api.mjs';
import {reconcileDuePayments} from './deal-sync/scheduler.mjs';
import {syncLinkedContacts} from './deal-sync/contact-sync.mjs';
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'}});
const b64=s=>{s=s.replace(/-/g,'+').replace(/_/g,'/');return Uint8Array.from(atob(s.padEnd(Math.ceil(s.length/4)*4,'=')),c=>c.charCodeAt(0))};
async function identity(req,env){
 const jwt=req.headers.get('Cf-Access-Jwt-Assertion');if(!jwt||!env.ACCESS_TEAM_DOMAIN||!env.ACCESS_AUD)return null;
 const parts=jwt.split('.');if(parts.length!==3)return null;
 try{const h=JSON.parse(new TextDecoder().decode(b64(parts[0]))),p=JSON.parse(new TextDecoder().decode(b64(parts[1])));if(h.alg!=='RS256'||p.iss!==`https://${env.ACCESS_TEAM_DOMAIN}`||!(Array.isArray(p.aud)?p.aud:[p.aud]).includes(env.ACCESS_AUD)||!Number.isFinite(p.exp)||p.exp<=Date.now()/1000||p.nbf>Date.now()/1000||!p.email)return null;
 const keys=await fetch(`https://${env.ACCESS_TEAM_DOMAIN}/cdn-cgi/access/certs`);if(!keys.ok)return null;const key=(await keys.json()).keys.find(k=>k.kid===h.kid);if(!key)return null;const pub=await crypto.subtle.importKey('jwk',key,{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);return await crypto.subtle.verify('RSASSA-PKCS1-v1_5',pub,b64(parts[2]),new TextEncoder().encode(`${parts[0]}.${parts[1]}`))?p.email.toLowerCase():null}catch{return null}
}
export default {async scheduled(controller,env,ctx){
 const now=Math.floor(controller.scheduledTime/1000);
 if(env.SYNC_SCHEDULER_ENABLED==='true')ctx.waitUntil(reconcileDuePayments(env,now));
 if(env.CONTACT_SYNC_ENABLED==='true')ctx.waitUntil(syncLinkedContacts(env,now));
},async fetch(req,env){const url=new URL(req.url);const user=await identity(req,env);if(!user)return json({error:"Cloudflare Access authorization required"},401);if(!url.pathname.startsWith('/api/')){const asset=await env.ASSETS.fetch(req);const headers=new Headers(asset.headers);headers.set('cache-control','no-store');return new Response(asset.body,{status:asset.status,statusText:asset.statusText,headers})}
 if(req.method==='POST'&&req.headers.get('Origin')!==url.origin)return json({error:"Invalid request source"},403);
 const db=env.DB,now=Math.floor(Date.now()/1000);
 if(req.method==='GET'&&!await canAccessClientRoute(req,env,user,url,null))return json({error:'Client not found or access restricted'},404);
 const analytics=await analyticsApi(req,env,user,url);if(analytics)return analytics;
 if(req.method==='GET'){const d=await deliverablesApi(req,env,user,null,url,now);if(d)return d;const c=await chatApi(req,env,user,null,url,now);if(c)return c;}
 if(req.method==='GET'&&url.pathname==='/api/me')return json({username:user,csrf:'access',personalClients:scoped(env,user),isOwner:user===String(env.OWNER_EMAIL||'').toLowerCase()});
 if(req.method==='GET'&&url.pathname==='/api/stats'){const [r,w,c]=await Promise.all([db.prepare("SELECT count(*) n FROM leads WHERE status IN ('ready','retry') AND available_at<=? AND (reserved_until IS NULL OR reserved_until<=?) AND NOT EXISTS (SELECT 1 FROM clients c WHERE c.lead_id=leads.id)").bind(now,now).first(),db.prepare("SELECT count(*) n FROM leads WHERE status='retry' AND available_at>? AND NOT EXISTS (SELECT 1 FROM clients c WHERE c.lead_id=leads.id)").bind(now).first(),db.prepare('SELECT result,count(*) n FROM calls GROUP BY result').all()]);return json({ready:r.n,waiting:w.n,counts:Object.fromEntries(c.results.map(x=>[x.result,x.n]))})}
 if(req.method==='GET' && url.pathname.startsWith('/api/client')){const response=await clientsApi(req,env,user,null,url,now);if(response)return response;}
 if(req.method!=='POST')return json({error:"Not found"},404);
 let data;try{if(Number(req.headers.get('content-length')||0)>1000000)return json({error:"Request too big"},413);data=await req.json()}catch{return json({error:"Invalid request"},400)}
 if(!await canAccessClientRoute(req,env,user,url,data))return json({error:'Client not found or access restricted'},404);
 {const d=await deliverablesApi(req,env,user,data,url,now);if(d)return d;const c=await chatApi(req,env,user,data,url,now);if(c)return c;}
 if(url.pathname.startsWith('/api/client')){const response=await clientsApi(req,env,user,data,url,now);if(response)return response;}
 if(url.pathname==='/api/next'){const lead=await db.prepare("UPDATE leads SET reserved_by=?,reserved_until=? WHERE id=(SELECT id FROM leads WHERE status IN ('ready','retry') AND ((reserved_by=? AND reserved_until>?) OR (available_at<=? AND (reserved_until IS NULL OR reserved_until<=?))) AND NOT EXISTS (SELECT 1 FROM clients c WHERE c.lead_id=leads.id) ORDER BY CASE WHEN reserved_by=? AND reserved_until>? THEN 0 ELSE 1 END,available_at,id LIMIT 1) RETURNING *").bind(user,now+1800,user,now,now,now,user,now).first();return json({lead})}
 if(url.pathname==='/api/result'){if(!['connected','no_answer','declined','do_not_call','invalid'].includes(data.result)||!Number.isInteger(data.lead_id))return json({error:"Incorrect result"},400);let id=crypto.randomUUID();let note=String(data.note||'').slice(0,2000);let st=data.result==='no_answer'?'retry':data.result;let res=await db.batch([db.prepare('INSERT INTO calls(lead_id,operator,result,note,created_at,request_id) SELECT id,?,?,?,?,? FROM leads WHERE id=? AND reserved_by=? AND reserved_until>?').bind(user,data.result,note,now,id,data.lead_id,user,now),db.prepare('UPDATE leads SET status=?,available_at=?,reserved_by=NULL,reserved_until=NULL WHERE id=? AND EXISTS (SELECT 1 FROM calls WHERE request_id=?)').bind(st,st==='retry'?now+1800:0,data.lead_id,id)]);if(!res[0].meta.changes)return json({error:"The card has expired"},409);return json({ok:true})}
 if(url.pathname==='/api/import'){if(user!==String(env.OWNER_EMAIL||'').toLowerCase())return json({error:"Only the owner can upload companies"},403);if(!Array.isArray(data.leads)||data.leads.length>200)return json({error:"Maximum 200 companies"},400);const statements=[];for(const x of data.leads){let phone=String(x.phone||'').replace(/\D/g,'');let name=String(x.name||'').trim().slice(0,200);if(phone.length<10||phone.length>15||!name)continue;let identity=phone+'|'+name.toLowerCase().replace(/\s+/g,' ');statements.push(db.prepare('INSERT OR IGNORE INTO leads(name,phone,address,website,maps,details,source_id,identity) VALUES(?,?,?,?,?,?,?,?)').bind(name,phone,String(x.address||'').slice(0,500),String(x.website||'').slice(0,1000),String(x.maps||'').slice(0,1000),String(x.details||'').slice(0,4000),String(x.source_id||'').slice(0,200),identity))}if(!statements.length)return json({added:0});let res=await db.batch(statements);return json({added:res.reduce((n,x)=>n+x.meta.changes,0)})}
 return json({error:"Not found"},404);
}};
