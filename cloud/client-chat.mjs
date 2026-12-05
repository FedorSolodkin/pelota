// Per-client chat between operators and the administrator, and in-cabinet
// notifications. Everyone signed in through Cloudflare Access may read and
// write a card's chat; notifications are only ever readable by their recipient.
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'}});
const validId=s=>typeof s==='string'&&/^[a-f0-9-]{36}$/.test(s);
export const topics={general:"General",before_demo:"Requests before demo",demo_feedback:"Demo feedback",site_feedback:"Website feedback"};
const ownerOf=env=>String(env.OWNER_EMAIL||'').trim().toLowerCase();
const short=(s,n=140)=>{s=String(s).replace(/\s+/g,' ').trim();return s.length>n?s.slice(0,n-1)+'…':s};

// Operators connected to a card: who created it, who holds it now, and every
// non-admin who wrote in its chat. The administrator is always added
// separately. The actor never notifies themselves.
export async function cardRecipients(env,clientId,actor){
 const owner=ownerOf(env);
 if(env.OPERATOR_CLIENT_ISOLATION==='true'){
  const card=await env.DB.prepare('SELECT assigned_operator FROM clients WHERE id=? AND test_deal=0').bind(clientId).first();
  return [...new Set([owner,card?.assigned_operator])].filter(email=>email&&email!==actor);
 }
 const [card,people]=await Promise.all([
  env.DB.prepare("SELECT c.owner,(SELECT x.actor FROM client_events x WHERE x.client_id=c.id AND x.kind='status' AND x.body='interested' ORDER BY x.created_at,x.rowid LIMIT 1) AS creator FROM clients c WHERE c.id=?").bind(clientId).first(),
  env.DB.prepare('SELECT DISTINCT author FROM client_messages WHERE client_id=?').bind(clientId).all()
 ]);
 const set=new Set([card?.creator,card?.owner,...people.results.map(x=>x.author)].filter(x=>typeof x==='string'&&x.includes('@')).map(x=>x.toLowerCase()));
 if(owner)set.add(owner);
 set.delete(String(actor).toLowerCase());
 return [...set];
}
export function notificationStatements(env,{recipients,clientId,kind,actor,body,now}){
 return recipients.map(r=>env.DB.prepare('INSERT INTO notifications(id,recipient,client_id,kind,actor,body,created_at) VALUES(?,?,?,?,?,?,?)').bind(crypto.randomUUID(),r,clientId,kind,actor,short(body,300),now));
}
// Used by other modules (e.g. a new demo or site link). Never throws: a failed
// notification must not undo the change it reports.
export async function notifyCard(env,{clientId,kind,actor,body,now}){
 try{
  const recipients=await cardRecipients(env,clientId,actor);
  const stmts=notificationStatements(env,{recipients,clientId,kind,actor,body,now});
  if(stmts.length)await env.DB.batch(stmts);
  return recipients.length;
 }catch{return 0}
}

export async function chatApi(req,env,user,data,url,now){
 const path=url.pathname,db=env.DB,isAdmin=user===ownerOf(env);
 if(req.method==='GET'&&path==='/api/client-messages'){
  const id=url.searchParams.get('id');if(!validId(id))return json({error:"Invalid card"},400);
  const client=await db.prepare('SELECT id FROM clients WHERE id=?').bind(id).first();if(!client)return json({error:"Card not found"},404);
  const rows=await db.prepare('SELECT id,author,topic,body,created_at FROM client_messages WHERE client_id=? ORDER BY created_at,rowid LIMIT 500').bind(id).all();
  const owner=ownerOf(env);
  return json({messages:rows.results.map(m=>({...m,fromAdmin:m.author===owner})),topics,isAdmin,me:user});
 }
 if(req.method==='POST'&&path==='/api/client-message'){
  if(!validId(data?.id))return json({error:"Invalid card"},400);
  const topic=Object.hasOwn(topics,data.topic)?data.topic:null;if(!topic)return json({error:"Select a topic"},400);
  const body=String(data.body??'').trim();if(!body)return json({error:"Write a message"},400);if(body.length>4000)return json({error:"Message longer than 4000 characters"},400);
  const client=await db.prepare('SELECT company FROM clients WHERE id=?').bind(data.id).first();if(!client)return json({error:"Card not found"},404);
  const id=crypto.randomUUID(),recipients=await cardRecipients(env,data.id,user);
  const label=(isAdmin?"Administrator":user)+' · '+client.company+' · '+topics[topic]+': '+body;
  await db.batch([db.prepare('INSERT INTO client_messages(id,client_id,author,topic,body,created_at) VALUES(?,?,?,?,?,?)').bind(id,data.id,user,topic,body,now),...notificationStatements(env,{recipients,clientId:data.id,kind:'message',actor:user,body:label,now})]);
  return json({ok:true,id,notified:recipients.length});
 }
 if(req.method==='GET'&&path==='/api/notifications'){
  const scope=env.OPERATOR_CLIENT_ISOLATION==='true'&&!isAdmin?' AND EXISTS (SELECT 1 FROM clients c2 WHERE c2.id=n.client_id AND c2.assigned_operator=n.recipient AND c2.test_deal=0)':'';
  const [unread,items]=await Promise.all([
   db.prepare('SELECT count(*) AS n FROM notifications n WHERE n.recipient=? AND n.read_at IS NULL'+scope).bind(user).first(),
   db.prepare('SELECT n.id,n.client_id,n.kind,n.actor,n.body,n.created_at,n.read_at,c.company FROM notifications n LEFT JOIN clients c ON c.id=n.client_id WHERE n.recipient=?'+scope+' ORDER BY n.created_at DESC,n.rowid DESC LIMIT 50').bind(user).all()
  ]);
  return json({unread:unread?.n||0,items:items.results});
 }
 if(req.method==='POST'&&path==='/api/notifications-read'){
  let result;
  if(data?.all===true)result=await db.prepare('UPDATE notifications SET read_at=? WHERE recipient=? AND read_at IS NULL').bind(now,user).run();
  else if(validId(data?.client_id))result=await db.prepare('UPDATE notifications SET read_at=? WHERE recipient=? AND client_id=? AND read_at IS NULL').bind(now,user,data.client_id).run();
  else if(validId(data?.id))result=await db.prepare('UPDATE notifications SET read_at=? WHERE recipient=? AND id=? AND read_at IS NULL').bind(now,user,data.id).run();
  else return json({error:"Invalid request"},400);
  return json({ok:true,updated:result.meta.changes});
 }
 return null;
}
