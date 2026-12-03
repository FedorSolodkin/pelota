import {refreshPaymentSnapshot} from './payment-snapshots.mjs';
import {refreshSubscriptionSnapshot} from './subscription-snapshots.mjs';
import {refreshDocumentSnapshot} from './document-snapshots.mjs';
const types=[{table:'payment_snapshots',id:'invoice_id',live:true},{table:'subscription_snapshots',id:'subscription_id',live:true},{table:'document_snapshots',id:'document_id',live:true}];
// Bounded staging scheduler; it does not create bindings or change HighLevel.
export async function reconcileDuePayments(env,now,{limit=4,refresh=refreshPaymentSnapshot,refreshSubscription=refreshSubscriptionSnapshot,refreshDocument=refreshDocumentSnapshot}={}){
 if(!Number.isInteger(now)||!Number.isInteger(limit)||limit<1||limit>4)throw Error('invalid scheduler parameters');
 let checked=0,errors=0;
 for(let i=0;i<limit;i++){
  let row,type,index;
  for(let n=0;n<types.length;n++){
   index=(i+n)%types.length;type=types[index];const filter=type.live?'live_mode=1 AND ':'';
   row=await env.DB.prepare(`UPDATE ${type.table} SET lock_until=? WHERE rowid=(SELECT rowid FROM ${type.table} WHERE ${filter}next_check_at<=? AND lock_until<=? ORDER BY next_check_at,${type.id} LIMIT 1) RETURNING ${type.id} AS item_id,lock_until`).bind(now+120,now,now).first();
   if(row)break;
  }
  if(!row)break;
  let issue=null;try{const result=index===0?await refresh(env,row.item_id,true,now):index===1?await refreshSubscription(env,row.item_id,true,now):await refreshDocument(env,row.item_id,true,now);if(result.status==='unknown')issue='unavailable';else if(result.status==='not_confirmed'&&!(index===2&&result.sent))issue='evidence_mismatch';else if(result.status==='superseded')issue='superseded'}catch{issue='unavailable'}
  if(issue)errors++;
  // Releasing is conditional on the original lease so a stale run cannot
  // reschedule a row that was acquired by a newer run.
  const liveFilter=type.live?' AND live_mode=1':'';
  // Refresh before the 15-minute evidence expiry, leaving time for a later
  // cron invocation if a request is delayed or another row has the lease.
  await env.DB.prepare(`UPDATE ${type.table} SET next_check_at=?,lock_until=0,last_attempt=?,last_error=? WHERE ${type.id}=?${liveFilter} AND lock_until=?`).bind(now+600,now,issue,row.item_id,row.lock_until).run();
  checked++;
 }
 return {checked,errors};
}
