// Token lifecycle primitives. No routes are mounted by this module.
// A caller must authenticate the owner before initial installation or reconnect.
const LOCATION='ib6lBdH2wHHOrNYybOEo';
const COMPANY='9mOdYSSrjwHQ6ohsVj5a';
const allowed=new Set(['invoices.readonly','oauth.readonly','oauth.write']);
const encoder=new TextEncoder(), decoder=new TextDecoder();
const b64=bytes=>btoa(String.fromCharCode(...bytes));
const unb64=text=>Uint8Array.from(atob(text),c=>c.charCodeAt(0));
const aad=encoder.encode('peloni-sandbox-location-token-v1:'+LOCATION);
async function keyFromBase64(secret){
 let bytes;try{bytes=unb64(secret)}catch{throw Error('Invalid vault key')}
 if(bytes.length!==32)throw Error('Invalid vault key');
 return crypto.subtle.importKey('raw',bytes,{name:'AES-GCM'},false,['encrypt','decrypt']);
}
function validToken(data,now){
 const scopes=typeof data?.scope==='string'?data.scope.trim().split(/\s+/):[];
 return data?.locationId===LOCATION && (data.companyId==null||data.companyId===COMPANY) &&
  (data.userType==null||data.userType==='Location') && typeof data.access_token==='string' && data.access_token.length>0 &&
  typeof data.refresh_token==='string' && data.refresh_token.length>0 && Number.isInteger(data.expires_in) && data.expires_in>0 && data.expires_in<=172800 &&
  Number.isInteger(now) && scopes.includes('invoices.readonly') && scopes.every(s=>allowed.has(s)) && new Set(scopes).size===scopes.length;
}
export async function sealSandboxToken(data,secret,now){
 if(!validToken(data,now))throw Error('Invalid sandbox token');
 const iv=crypto.getRandomValues(new Uint8Array(12));
 const payload={access_token:data.access_token,refresh_token:data.refresh_token,expires_at:now+data.expires_in,scope:data.scope,locationId:LOCATION};
 const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad},await keyFromBase64(secret),encoder.encode(JSON.stringify(payload)));
 return {iv:b64(iv),ciphertext:b64(new Uint8Array(encrypted))};
}
export async function openSandboxToken(row,secret){
 const iv=unb64(row.iv);if(iv.length!==12)throw Error('Invalid vault record');
 const plaintext=await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:aad},await keyFromBase64(secret),unb64(row.ciphertext));
 const token=JSON.parse(decoder.decode(plaintext));
 if(token.locationId!==LOCATION||!Number.isInteger(token.expires_at)||typeof token.access_token!=='string'||!token.access_token||typeof token.refresh_token!=='string'||!token.refresh_token)throw Error('Invalid vault record');
 return token;
}
// Invoke only after an owner-authenticated, state-bound sandbox authorization.
// Existing credentials cannot be overwritten by another installation callback.
export async function initializeSandboxToken(data,secret,store,now){
 const encrypted=await sealSandboxToken(data,secret,now);
 return await store.initialize(encrypted);
}

// A refresh token may be rotated by HighLevel even if its response is lost.
// Claim is atomic and never expires automatically: failures require reconnect,
// so concurrent or delayed work cannot reuse a possibly consumed refresh token.
export async function refreshSandboxToken(env,store,{request=fetch,now=()=>Math.floor(Date.now()/1000)}={}){
 if(!env.OAUTH_CLIENT_ID||!env.OAUTH_CLIENT_SECRET||!env.TEST_TOKEN_KEY)throw Error('Unavailable');
 const row=await store.claim();if(!row)return {status:'unavailable'};
 try{
  const token=await openSandboxToken(row,env.TEST_TOKEN_KEY);
  const body=new URLSearchParams({client_id:env.OAUTH_CLIENT_ID,client_secret:env.OAUTH_CLIENT_SECRET,grant_type:'refresh_token',refresh_token:token.refresh_token,user_type:'Location'});
  const response=await request('https://services.leadconnectorhq.com/oauth/token',{method:'POST',headers:{Version:'2021-07-28','Content-Type':'application/x-www-form-urlencoded',Accept:'application/json'},body,signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw Error('Refresh failed');
  const encrypted=await sealSandboxToken(await response.json(),env.TEST_TOKEN_KEY,now());
  if(!await store.complete(row.revision,encrypted))throw Error('Refresh superseded');
  return {status:'ready'};
 }catch{
  try{await store.fail(row.revision)}catch{}
  return {status:'reconnect_required'};
 }
}
export async function refreshSandboxTokenIfDue(env,store,{now=()=>Math.floor(Date.now()/1000),request=fetch}={}){
 const row=await store.read();if(!row||row.status!=='ready')return {status:'unavailable'};
 try{
  const token=await openSandboxToken(row,env.TEST_TOKEN_KEY);
  if(token.expires_at>now()+7200)return {status:'not_due'};
  return refreshSandboxToken(env,store,{request,now});
 }catch{return {status:'unavailable'}}
}
export function sandboxTokenStore(db){
 return {
  async read(){return db.prepare('SELECT iv,ciphertext,status FROM sandbox_oauth_vault WHERE id=1').first()},
  async initialize(value){const r=await db.prepare("INSERT OR IGNORE INTO sandbox_oauth_vault(id,iv,ciphertext,status,revision) VALUES(1,?,?,'ready',0)").bind(value.iv,value.ciphertext).run();return r.meta.changes===1},
  async claim(){return db.prepare("UPDATE sandbox_oauth_vault SET status='refreshing',revision=revision+1 WHERE id=1 AND status='ready' RETURNING iv,ciphertext,revision").first()},
  async complete(revision,value){const r=await db.prepare("UPDATE sandbox_oauth_vault SET iv=?,ciphertext=?,status='ready' WHERE id=1 AND revision=? AND status='refreshing'").bind(value.iv,value.ciphertext,revision).run();return r.meta.changes===1},
  async fail(revision){await db.prepare("UPDATE sandbox_oauth_vault SET status='reconnect_required' WHERE id=1 AND revision=? AND status='refreshing'").bind(revision).run()}
 };
}
