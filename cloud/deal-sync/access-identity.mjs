const b64=s=>{s=s.replace(/-/g,'+').replace(/_/g,'/');return Uint8Array.from(atob(s.padEnd(Math.ceil(s.length/4)*4,'=')),c=>c.charCodeAt(0))};
// Cloudflare Access must protect the hostname as well as provide the JWT.
export async function accessIdentity(req,env,{request=fetch,now=()=>Date.now()/1000}={}){
 const jwt=req.headers.get('Cf-Access-Jwt-Assertion');if(!jwt||!env.ACCESS_TEAM_DOMAIN||!env.ACCESS_AUD)return null;
 const parts=jwt.split('.');if(parts.length!==3)return null;
 try{
  const h=JSON.parse(new TextDecoder().decode(b64(parts[0]))),p=JSON.parse(new TextDecoder().decode(b64(parts[1])));
  if(h.alg!=='RS256'||p.iss!==`https://${env.ACCESS_TEAM_DOMAIN}`||!(Array.isArray(p.aud)?p.aud:[p.aud]).includes(env.ACCESS_AUD)||!Number.isFinite(p.exp)||p.exp<=now()||(p.nbf!=null&&(!Number.isFinite(p.nbf)||p.nbf>now()))||typeof p.email!=='string'||!p.email)return null;
  const keys=await request(`https://${env.ACCESS_TEAM_DOMAIN}/cdn-cgi/access/certs`);if(!keys.ok)return null;
  const key=(await keys.json()).keys.find(k=>k.kid===h.kid);if(!key)return null;
  const pub=await crypto.subtle.importKey('jwk',key,{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
  return await crypto.subtle.verify('RSASSA-PKCS1-v1_5',pub,b64(parts[2]),new TextEncoder().encode(`${parts[0]}.${parts[1]}`))?p.email.toLowerCase():null;
 }catch{return null}
}
export async function sandboxOwner(req,env,options){
 const owner=String(env.OWNER_EMAIL||'').trim().toLowerCase();
 return Boolean(owner && await accessIdentity(req,env,options)===owner);
}
