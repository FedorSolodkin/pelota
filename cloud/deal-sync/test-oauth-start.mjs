// Test-only OAuth initiation. The caller must persist hashes in an isolated
// store, enforce expiry and atomic single-use, and confine the app to sandbox.
export async function testOAuthStart(req, env, {storeState} = {}) {
 if (req.method !== 'POST' || typeof storeState !== 'function') return new Response('Unavailable', {status:503});
 let destination;
 try { destination = new URL(env.OAUTH_INSTALL_URL); } catch { return new Response('Unavailable', {status:503}); }
 const allowed={response_type:'code',redirect_uri:'https://peloni-crm-webhook-test.shortsmaestro4.workers.dev/oauth/callback',client_id:'6b113e85179caf1c4b039d3f-mx7ex8t2',scope:'invoices.readonly oauth.write',version_id:'6b113e85179caf1c4b039d3f'};
 const isStandard=env.TEST_LOCATION_ID==='ib6lBdH2wHHOrNYybOEo'&&env.TEST_APP_ID==='6b113e85179caf1c4b039d3f'&&destination.hostname==='marketplace.gohighlevel.com'&&destination.pathname==='/v2/oauth/chooselocation'&&[...destination.searchParams].length===Object.keys(allowed).length&&Object.entries(allowed).every(([k,v])=>destination.searchParams.getAll(k).length===1&&destination.searchParams.get(k)===v);
 const testPath=`/v2/location/${env.TEST_LOCATION_ID}/integration/${env.TEST_APP_ID}/versions/${env.TEST_APP_ID}`;
 const isSandbox=env.TEST_LOCATION_ID==='ib6lBdH2wHHOrNYybOEo' && env.TEST_APP_ID==='6b113e85179caf1c4b039d3f' && destination.hostname==='app.gohighlevel.com' && destination.pathname===testPath && !destination.search;
 if (destination.protocol !== 'https:' || (!isStandard && !isSandbox) ||
     destination.username || destination.password || destination.port || destination.hash || destination.searchParams.has('state')) {
  return new Response('Unavailable', {status:503});
 }
 const bytes = crypto.getRandomValues(new Uint8Array(32));
 const state = Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
 const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(state));
 const hash = Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
 try { await storeState(hash,Date.now()+300000); } catch { return new Response('Unavailable',{status:503}); }
 destination.searchParams.set('state',state);
 return new Response(null,{status:303,headers:{location:destination.toString(),'cache-control':'no-store','referrer-policy':'no-referrer','set-cookie':`peloni_test_oauth=${state}; Max-Age=300; Path=/oauth; Secure; HttpOnly; SameSite=Lax`}});
}
