import {checkSandboxLocationToken} from './test-location-token.mjs';
// Isolated sandbox callback. The caller must
// issue a cryptographically random state bound to an HttpOnly SameSite=Lax cookie
// and atomically claim its unexpired hash in the isolated database.
export async function testOAuthCallback(req,env,{claimState,exchange=fetch,onValidated,requireCompany=false}={}){
 if(req.method!=='GET'||!env.OAUTH_CLIENT_ID||!env.OAUTH_CLIENT_SECRET||!env.TEST_LOCATION_ID||typeof claimState!=='function')return new Response('Unavailable',{status:503});
 const u=new URL(req.url),states=u.searchParams.getAll('state'),codes=u.searchParams.getAll('code');
 if(states.length!==1||codes.length!==1||!/^[A-Za-z0-9_-]{32,128}$/.test(states[0])||!/^[A-Za-z0-9_-]{1,512}$/.test(codes[0]))return new Response('Invalid authorization',{status:400});
 const cookies=(req.headers.get('cookie')||'').split(';').map(x=>x.trim()).filter(x=>x.startsWith('peloni_test_oauth='));
 if(cookies.length!==1||cookies[0].slice('peloni_test_oauth='.length)!==states[0])return new Response('Invalid authorization',{status:400});
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(states[0]));
 const hash=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
 if(!await claimState(hash))return new Response('Invalid authorization',{status:400});
 const headers={'cache-control':'no-store','referrer-policy':'no-referrer','set-cookie':'peloni_test_oauth=; Max-Age=0; Path=/oauth; Secure; HttpOnly; SameSite=Lax'};
 try{
  const body=new URLSearchParams({client_id:env.OAUTH_CLIENT_ID,client_secret:env.OAUTH_CLIENT_SECRET,grant_type:'authorization_code',user_type:'Location',code:codes[0],redirect_uri:'https://peloni-crm-webhook-test.shortsmaestro4.workers.dev/oauth/callback'});
  const r=await exchange('https://services.leadconnectorhq.com/oauth/token',{method:'POST',headers:{Version:'2021-07-28','Content-Type':'application/x-www-form-urlencoded',Accept:'application/json'},body,signal:AbortSignal.timeout(10000)});
  if(!r.ok)return new Response('Authorization not confirmed',{status:502,headers});
  const data=await r.json();
  if(data.userType==='Company'){
   let reason='configuration';
   const ok=env.TEST_LOCATION_ID==='ib6lBdH2wHHOrNYybOEo' && env.TEST_COMPANY_ID==='9mOdYSSrjwHQ6ohsVj5a' && await checkSandboxLocationToken(data,env.TEST_COMPANY_ID,exchange,r=>{reason=r},undefined,onValidated);
   return new Response(ok?'Test sandbox token and draft invoice access confirmed.':'Test location exchange not confirmed: '+reason,{status:ok?200:403,headers});
  }
  if(requireCompany)return new Response('Test company token required',{status:403,headers});
  const scopes=typeof data.scope==='string'?data.scope.trim().split(/\s+/).filter(Boolean):[];
  const failures=[];
  if(data.locationId!==env.TEST_LOCATION_ID)failures.push('location');
  if(data.userType!=='Location')failures.push(data.userType==='Company'?'company_token':'token_type_unknown');
  if(scopes.length!==2||new Set(scopes).size!==2||!scopes.includes('invoices.readonly')||!scopes.includes('oauth.write'))failures.push('scope');
  if(typeof data.access_token!=='string'||!data.access_token)failures.push('access_token');
  if(failures.length)return new Response('Test account not confirmed: '+failures.join(','),{status:403,headers});
  // The token is intentionally discarded in this connectivity test.
  return new Response('Test account authorized. Return to the setup.',{status:200,headers});
 }catch{return new Response('Authorization unavailable',{status:502,headers})}
}
