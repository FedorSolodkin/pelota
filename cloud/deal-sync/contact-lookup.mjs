const idOk=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(s);
export async function lookupContactByEmail(env,email,{request=fetch}={}){
 if(!idOk(env.HIGHLEVEL_LOCATION_ID)||!env.HIGHLEVEL_API_TOKEN||typeof email!=='string'||email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw Error('Invalid lookup');
 const url=new URL('https://services.leadconnectorhq.com/contacts/lookup');
 url.searchParams.set('locationId',env.HIGHLEVEL_LOCATION_ID);url.searchParams.set('email',email.trim());url.searchParams.set('limit','2');
 const response=await request(url.toString(),{headers:{Authorization:'Bearer '+env.HIGHLEVEL_API_TOKEN,Version:'v3',Accept:'application/json'},signal:AbortSignal.timeout(10000)});
 if(!response.ok)throw Error('Lookup unavailable');
 const body=await response.json();
 if(!Array.isArray(body?.contacts)||body.contacts.length>2||body.contacts.some(c=>!idOk(c?.id)||c.locationId!==env.HIGHLEVEL_LOCATION_ID))throw Error('Invalid lookup response');
 // Additional emails may match and duplicates may exist. Never auto-bind on a
 // partial or ambiguous result; the manager must confirm the returned contact.
 if(body.nextCursor||body.contacts.length>1)return {status:'ambiguous'};
 if(!body.contacts.length)return {status:'not_found'};
 const c=body.contacts[0];return {status:'candidate',contact:{id:c.id,name:String(c.contactName||c.name||[c.firstName,c.lastName].filter(Boolean).join(' ')).slice(0,250),company:String(c.companyName||'').slice(0,250),email:String(c.email||'').slice(0,250),phone:String(c.phone||'').slice(0,100)}};
}
