const idOk = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(value);

// Polls a bounded number of explicitly linked clients. Observations are never
// treated as proof of payment/signature or written back to HighLevel.
export async function syncLinkedContacts(env, now, {limit=10, request=fetch, clientId=null}={}) {
 if (!Number.isInteger(now) || !Number.isInteger(limit) || limit < 1 || limit > 25) throw Error('Invalid sync settings');
 if (clientId!==null && (typeof clientId!=='string' || !/^[a-f0-9-]{36}$/.test(clientId))) throw Error('Invalid client');
 if (!env.HIGHLEVEL_API_TOKEN || !idOk(env.HIGHLEVEL_LOCATION_ID)) throw Error('HighLevel unavailable');
 const db=env.DB;
 // New links and changed links become due. Revision invalidates any in-flight
 // response for an earlier contact, even if a link is later switched back.
 await db.prepare(`INSERT INTO contact_sync_snapshots(client_id,contact_id)
  SELECT id,highlevel_id FROM clients WHERE highlevel_id<>'' AND (? IS NULL OR id=?)
  ON CONFLICT(client_id) DO UPDATE SET contact_id=excluded.contact_id,state='pending',tags_json='[]',checked_at=NULL,next_check_at=0,lease_until=0,revision=revision+1,last_error=NULL
  WHERE contact_sync_snapshots.contact_id<>excluded.contact_id`).bind(clientId,clientId).run();
 let checked=0, errors=0;
 for(let i=0;i<limit;i++) {
  const lease=crypto.randomUUID();
  const row=await db.prepare(`UPDATE contact_sync_snapshots SET lease_until=?,lease_token=?,revision=revision+1
   WHERE client_id=(SELECT s.client_id FROM contact_sync_snapshots s JOIN clients c ON c.id=s.client_id AND c.highlevel_id=s.contact_id
    WHERE s.next_check_at<=? AND s.lease_until<=? AND (? IS NULL OR s.client_id=?) ORDER BY s.next_check_at,s.client_id LIMIT 1)
   RETURNING client_id,contact_id,revision`).bind(now+120,lease,now,now,clientId,clientId).first();
  if(!row)break;
  let state='unavailable',tags='[]',error='unavailable';
  try {
   if(!idOk(row.contact_id))throw Error('Invalid contact');
   const response=await request('https://services.leadconnectorhq.com/contacts/'+encodeURIComponent(row.contact_id),{
    headers:{Authorization:'Bearer '+env.HIGHLEVEL_API_TOKEN,Version:'2021-07-28',Accept:'application/json'},signal:AbortSignal.timeout(10000)});
   if(!response.ok)throw Error('Contact unavailable');
   const {contact}=await response.json();
   if(!contact || contact.id!==row.contact_id || contact.locationId!==env.HIGHLEVEL_LOCATION_ID || !Array.isArray(contact.tags) || contact.tags.length>500 || contact.tags.some(t=>typeof t!=='string'||t.length>200))throw Error('Invalid contact response');
   tags=JSON.stringify(contact.tags);state='ready';error=null;
  } catch { errors++; }
  // Keep failed or stale reads visibly unavailable, and never write an old
  // response after relinking or a competing lease.
  await db.prepare(`UPDATE contact_sync_snapshots SET state=?,tags_json=?,checked_at=?,next_check_at=?,lease_until=0,lease_token=NULL,last_error=?
   WHERE client_id=? AND contact_id=? AND revision=? AND lease_token=? AND EXISTS (SELECT 1 FROM clients WHERE id=? AND highlevel_id=?)`)
   .bind(state,tags,state==='ready'?now:null,now+(state==='ready'?900:300),error,row.client_id,row.contact_id,row.revision,lease,row.client_id,row.contact_id).run();
  checked++;
 }
 return {checked,errors};
}
