import {sandboxOwner} from './access-identity.mjs';
import {testOAuthStart} from './test-oauth-start.mjs';
import {testOAuthCallback} from './test-oauth-callback.mjs';
import {initializeSandboxToken,sandboxTokenStore,refreshSandboxToken} from './token-vault.mjs';

// Unmounted until a Cloudflare Access application protects this exact host and
// its audience is configured. No authorization is inferred from OAuth state.
export async function sandboxVaultOAuth(req,env,dependencies){
 const url=new URL(req.url);
 if(url.hostname!=='peloni-crm-webhook-test.shortsmaestro4.workers.dev'||!env.TEST_TOKEN_KEY||!await sandboxOwner(req,env,dependencies.identity))return new Response('Forbidden',{status:403});
 if(url.pathname==='/oauth/start'){
  if(req.method==='GET')return new Response('<!doctype html><meta charset="utf-8"><title>PELONI sandbox test</title><form method="post"><button type="submit">Start sandbox authorization test</button></form><form method="post" action="/oauth/refresh"><button type="submit">Refresh sandbox token</button></form>',{headers:{'content-type':'text/html; charset=utf-8','cache-control':'no-store','content-security-policy':"default-src 'none'; form-action 'self' https://app.gohighlevel.com https://marketplace.gohighlevel.com; base-uri 'none'; frame-ancestors 'none'",'x-content-type-options':'nosniff'}});
  if(req.method!=='POST'||req.headers.get('Origin')!==url.origin)return new Response('Forbidden',{status:403});
  return testOAuthStart(req,env,dependencies.state);
 }
 if(url.pathname==='/oauth/callback'){
  return testOAuthCallback(req,env,{...dependencies.state,exchange:dependencies.exchange,requireCompany:true,onValidated:async data=>initializeSandboxToken(data,env.TEST_TOKEN_KEY,sandboxTokenStore(env.DB),Math.floor(Date.now()/1000))});
 }
 if(url.pathname==='/oauth/status' && req.method==='GET'){
  const row=await env.DB.prepare('SELECT status FROM sandbox_oauth_vault WHERE id=1').first();
  return Response.json({status:row?.status||'not_connected'},{headers:{'cache-control':'no-store'}});
 }
 if(url.pathname==='/oauth/refresh' && req.method==='POST'){
  if(req.headers.get('Origin')!==url.origin)return new Response('Forbidden',{status:403});
  const result=await refreshSandboxToken(env,sandboxTokenStore(env.DB));
  return Response.json(result,{status:result.status==='ready'?200:503,headers:{'cache-control':'no-store'}});
 }
 return new Response('Not found',{status:404});
}
