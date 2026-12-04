import {receiveTestWebhook} from './deal-sync/test-webhook-receiver.mjs';
import {testOAuthStateStore} from './deal-sync/test-oauth-state.mjs';
import {sandboxVaultOAuth} from './deal-sync/sandbox-vault-oauth.mjs';
import {sandboxTokenStore,refreshSandboxTokenIfDue} from './deal-sync/token-vault.mjs';
import {sandboxOwner} from './deal-sync/access-identity.mjs';
import {syncLinkedContacts} from './deal-sync/contact-sync.mjs';
import {lookupContactByEmail} from './deal-sync/contact-lookup.mjs';
import {createLinkedContact} from './deal-sync/contact-create.mjs';
import cabinet from './worker.mjs';
import {sandboxReadToken,stagingEvidenceEnv,reconcileStagingEvidence} from './deal-sync/staging-evidence.mjs';

const testClient='c0dec0de-0000-4000-8000-000000000003', testContact='70tfNs3vtvok3iiTqLgj';

export default {
 async scheduled(controller,env,ctx){ctx.waitUntil(refreshSandboxTokenIfDue(env,sandboxTokenStore(env.DB)));ctx.waitUntil(reconcileStagingEvidence(env,Math.floor(controller.scheduledTime/1000)))},
 async fetch(request,env){
  const path=new URL(request.url).pathname;
  if(path==='/oauth/staging'||path.startsWith('/oauth/staging/')){
   const url=new URL(request.url);
   if(url.hostname!=='peloni-crm-webhook-test.shortsmaestro4.workers.dev'||env.HIGHLEVEL_LOCATION_ID!=='ib6lBdH2wHHOrNYybOEo'||!await sandboxOwner(request,env))return new Response('Forbidden',{status:403});
   const suffix=path.slice('/oauth/staging'.length)||'/';
   if(suffix==='/api/client-contact-create'&&request.method==='POST'){
    let data;try{data=await request.clone().json()}catch{return new Response('Bad request',{status:400})}
    const client=await env.DB.prepare('SELECT company,email FROM clients WHERE id=?').bind(data?.id||'').first();
    if(client?.company!=='Sandbox UI creation fixture'||client.email!=='peloni-ui-create-test@example.invalid')return new Response('Forbidden',{status:403});
   }
   const target=new URL(request.url);target.pathname=suffix;
   // Evidence binding reads invoices/transactions/documents with the sealed sandbox OAuth token;
   // every other cabinet route keeps the sandbox contact tokens. Test-mode evidence only.
   const evidenceRoute=['/api/client-evidence-bind','/api/client-evidence-bind-status','/api/client-invoice-candidates'].includes(suffix);
   const readToken=evidenceRoute?await sandboxReadToken(env,Math.floor(Date.now()/1000)):null;
   const stageEnv=stagingEvidenceEnv({...env,CONTACT_CREATE_ENABLED:'true',HIGHLEVEL_API_TOKEN:env.SANDBOX_CONTACT_READ_TOKEN,HIGHLEVEL_WRITE_TOKEN:env.SANDBOX_CONTACT_WRITE_TOKEN},readToken);
   if(suffix==='/api/client-decisions'||suffix.startsWith('/api/client-decision-')){
    Object.assign(stageEnv,{
     GHL_DECISIONS_SIMULATED:'true',
     GHL_DECISIONS_ENABLED:'true',
     GHL_DECISIONS_ALLOWED:'demo_ready,website_agreed,webai_agreed,website_approved',
     HIGHLEVEL_DEMO_URL_FIELD_ID:'sandbox-simulation-field',
     HIGHLEVEL_WRITE_TOKEN:undefined,
    });
   }
   const response=await cabinet.fetch(new Request(target,request),stageEnv);
   const cabinetScripts=['/clients.js','/analytics.js','/deliverables.js'];
   if(request.method==='GET'&&response.ok&&(suffix==='/'||cabinetScripts.includes(suffix))){
    let body=(await response.text()).replaceAll('/api/','/oauth/staging/api/').replaceAll('b4RY8cIuenNge1EQfkVG','ib6lBdH2wHHOrNYybOEo');
    if(suffix==='/')for(const script of cabinetScripts)body=body.replace(`src="${script}"`,`src="/oauth/staging${script}"`);
    if(suffix==='/')body=body.replace('<div class="brand">PELONI','<div class="brand">SANDBOX • PELONI');
    const headers=new Headers(response.headers);headers.delete('content-length');return new Response(body,{status:response.status,headers});
   }
   return response;
  }
  if(path==='/oauth/contact-create-uncertain-test'){
   const url=new URL(request.url),id='c0dec0de-0000-4000-8000-000000000005';
   if(url.hostname!=='peloni-crm-webhook-test.shortsmaestro4.workers.dev'||env.HIGHLEVEL_LOCATION_ID!=='ib6lBdH2wHHOrNYybOEo'||!await sandboxOwner(request,env))return new Response('Forbidden',{status:403});
   if(request.method==='GET')return new Response('<!doctype html><meta charset="utf-8"><form method="post"><button>Run simulated lost response test</button></form>',{headers:{'content-type':'text/html; charset=utf-8','cache-control':'no-store','content-security-policy':"default-src 'none'; form-action 'self'; frame-ancestors 'none'"}});
   if(request.method!=='POST'||request.headers.get('Origin')!==url.origin)return new Response('Forbidden',{status:403});
   try{
    const now=Math.floor(Date.now()/1000),email='peloni-contact-uncertain-test@example.invalid';
    await env.DB.prepare("INSERT OR IGNORE INTO clients(id,company,contact_name,email,highlevel_id,owner,reserved_until,created_at,updated_at) VALUES(?,'Sandbox uncertain fixture','Sandbox Test',?,'',?,?,?,?)").bind(id,email,env.OWNER_EMAIL,now+1800,now,now).run();
    const client=await env.DB.prepare('SELECT company,email FROM clients WHERE id=?').bind(id).first();
    if(client?.company!=='Sandbox uncertain fixture'||client.email!==email)return new Response('Fixture conflict',{status:409});
    let writes=0;const simulated=async(_url,options)=>{if(options.method==='POST'){writes++;throw Error('Simulated lost response')}return Response.json({contacts:[]})};
    const testEnv={...env,HIGHLEVEL_API_TOKEN:'simulated',HIGHLEVEL_WRITE_TOKEN:'simulated'};
    const first=await createLinkedContact(testEnv,{clientId:id,user:env.OWNER_EMAIL,now},{request:simulated});
    const second=await createLinkedContact(testEnv,{clientId:id,user:env.OWNER_EMAIL,now},{request:simulated});
    const row=await env.DB.prepare('SELECT status FROM contact_creation_attempts WHERE client_id=?').bind(id).first();
    return Response.json({first:first.status,second:second.status,writes,journal:row?.status||null},{headers:{'cache-control':'no-store'}});
   }catch{return new Response('Temporary failure',{status:503,headers:{'cache-control':'no-store'}})}
  }
  if(path==='/oauth/contact-create-test'){
   const url=new URL(request.url),id='c0dec0de-0000-4000-8000-000000000004';
   if(url.hostname!=='peloni-crm-webhook-test.shortsmaestro4.workers.dev'||env.HIGHLEVEL_LOCATION_ID!=='ib6lBdH2wHHOrNYybOEo'||!await sandboxOwner(request,env))return new Response('Forbidden',{status:403});
   if(request.method==='GET')return new Response('<!doctype html><meta charset="utf-8"><form method="post"><button>Run sandbox contact creation</button></form>',{headers:{'content-type':'text/html; charset=utf-8','cache-control':'no-store','content-security-policy':"default-src 'none'; form-action 'self'; frame-ancestors 'none'"}});
   if(request.method!=='POST'||request.headers.get('Origin')!==url.origin||!env.SANDBOX_CONTACT_WRITE_TOKEN)return new Response('Forbidden',{status:403});
   try{
    const now=Math.floor(Date.now()/1000),email='peloni-contact-create-test-20261203@example.invalid';
    await env.DB.prepare("INSERT OR IGNORE INTO clients(id,company,contact_name,email,highlevel_id,owner,reserved_until,created_at,updated_at) VALUES(?,'Sandbox creation fixture','Sandbox Contact Test',?,'',?,?,?,?)").bind(id,email,env.OWNER_EMAIL,now+1800,now,now).run();
    const client=await env.DB.prepare('SELECT company,email FROM clients WHERE id=?').bind(id).first();
    if(client?.company!=='Sandbox creation fixture'||client.email!==email)return new Response('Fixture conflict',{status:409});
    const result=await createLinkedContact({...env,HIGHLEVEL_API_TOKEN:env.SANDBOX_CONTACT_READ_TOKEN,HIGHLEVEL_WRITE_TOKEN:env.SANDBOX_CONTACT_WRITE_TOKEN},{clientId:id,user:env.OWNER_EMAIL,now});
    return Response.json({status:result.status},{headers:{'cache-control':'no-store'}});
   }catch{return new Response('Temporary failure',{status:503,headers:{'cache-control':'no-store'}})}
  }
  if(path==='/oauth/contact-lookup-test'){
   const url=new URL(request.url);
   if(request.method!=='GET'||url.hostname!=='peloni-crm-webhook-test.shortsmaestro4.workers.dev'||env.HIGHLEVEL_LOCATION_ID!=='ib6lBdH2wHHOrNYybOEo'||!await sandboxOwner(request,env))return new Response('Forbidden',{status:403});
   try{const result=await lookupContactByEmail({...env,HIGHLEVEL_API_TOKEN:env.SANDBOX_CONTACT_READ_TOKEN},'peloni-sandbox@example.invalid');return Response.json({status:result.status,expected_contact:result.contact?.id==='tHb7Z7mdXAxvrU9Gga3X'},{headers:{'cache-control':'no-store'}})}catch{return new Response('Lookup unavailable',{status:503,headers:{'cache-control':'no-store'}})}
  }
  if(path==='/oauth/contact-sync-test'){
   const url=new URL(request.url);
   if(url.hostname!=='peloni-crm-webhook-test.shortsmaestro4.workers.dev'||env.HIGHLEVEL_LOCATION_ID!=='ib6lBdH2wHHOrNYybOEo'||!await sandboxOwner(request,env))return new Response('Forbidden',{status:403});
   if(request.method==='GET')return new Response('<!doctype html><meta charset="utf-8"><form method="post"><button>Run sandbox contact sync</button></form>',{headers:{'content-type':'text/html; charset=utf-8','cache-control':'no-store','content-security-policy':"default-src 'none'; form-action 'self'; frame-ancestors 'none'"}});
   if(request.method!=='POST'||request.headers.get('Origin')!==url.origin)return new Response('Forbidden',{status:403});
   try{
    await env.DB.prepare("INSERT OR IGNORE INTO clients(id,company,highlevel_id,created_at,updated_at) VALUES(?,'Sandbox sync fixture',?,0,0)").bind(testClient,testContact).run();
    const client=await env.DB.prepare('SELECT highlevel_id,company FROM clients WHERE id=?').bind(testClient).first();
    if(client?.highlevel_id!==testContact||client.company!=='Sandbox sync fixture')return new Response('Fixture conflict',{status:409});
    const result=await syncLinkedContacts({...env,HIGHLEVEL_API_TOKEN:env.SANDBOX_CONTACT_READ_TOKEN},Math.floor(Date.now()/1000),{clientId:testClient,limit:1});
    const row=await env.DB.prepare('SELECT state,checked_at,tags_json FROM contact_sync_snapshots WHERE client_id=? AND contact_id=?').bind(testClient,testContact).first();
    return Response.json({result,observation:row?{state:row.state,checked_at:row.checked_at,expected_test_tag:JSON.parse(row.tags_json).includes('follow-up')}:null},{headers:{'cache-control':'no-store'}});
   }catch{return new Response('Temporary failure',{status:503,headers:{'cache-control':'no-store'}})}
  }
  if(['/oauth/start','/oauth/callback','/oauth/status','/oauth/refresh'].includes(path)){
   try{return await sandboxVaultOAuth(request,{...env,TEST_LOCATION_ID:env.HIGHLEVEL_LOCATION_ID},{state:testOAuthStateStore(env.DB)})}
   catch{return new Response('Temporary failure',{status:503,headers:{'cache-control':'no-store'}})}
  }
  if(path!=='/test-invoice-event')return new Response('Not found',{status:404});
  try{return await receiveTestWebhook(request,{locationId:env.HIGHLEVEL_LOCATION_ID,store:async ({digest,receivedAt,kind})=>{
   await env.DB.prepare('INSERT OR IGNORE INTO webhook_test_observations(digest,received_at,kind) VALUES(?,?,?)').bind(digest,receivedAt,kind).run();
  }})}catch{return new Response('Temporary failure',{status:503,headers:{'cache-control':'no-store'}})}
 }
};
