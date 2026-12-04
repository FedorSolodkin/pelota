import {refreshPaymentSnapshot} from './payment-snapshots.mjs';
import {refreshSubscriptionSnapshot} from './subscription-snapshots.mjs';
import {refreshDocumentSnapshot} from './document-snapshots.mjs';
import {evidenceLiveMode,testDealsEnabled} from './evidence-mode.mjs';
const types=[{table:'payment_snapshots',id:'invoice_id'},{table:'subscription_snapshots',id:'subscription_id'},{table:'document_snapshots',id:'document_id'}];
// Bounded staging scheduler; it does not create bindings or change HighLevel.
export async function reconcileDuePayments(env,now,{limit=4,refresh=refreshPaymentSnapshot,refreshSubscription=refreshSubscriptionSnapshot,refreshDocument=refreshDocumentSnapshot}={}){
 if(!Number.isInteger(now)||!Number.isInteger(limit)||limit<1||limit>4)throw Error('invalid scheduler parameters');
 // Only rows of this deployment's single evidence mode are ever leased or refreshed.
 const baseLive=evidenceLiveMode(env),base=Number(baseLive);
 // A production deployment additionally refreshes test-mode rows, but only of
 // cards the owner marked as test deals.
 const testDeals=testDealsEnabled(env);
 let checked=0,errors=0;
 for(let i=0;i<limit;i++){
  let row,type,index;
  for(let n=0;n<types.length;n++){
   index=(i+n)%types.length;type=types[index];
   row=await env.DB.prepare(`UPDATE ${type.table} SET lock_until=? WHERE rowid=(SELECT rowid FROM ${type.table} t WHERE (t.live_mode=?${testDeals?' OR (t.live_mode=0 AND EXISTS (SELECT 1 FROM clients c WHERE c.id=t.deal_id AND c.test_deal=1))':''}) AND t.next_check_at<=? AND t.lock_until<=? ORDER BY t.next_check_at,t.${type.id} LIMIT 1) RETURNING ${type.id} AS item_id,lock_until,live_mode`).bind(now+120,base,now,now).first();
   if(row)break;
  }
  if(!row)break;
  const liveMode=row.live_mode===1,mode=row.live_mode;
  let issue=null;try{const result=index===0?await refresh(env,row.item_id,liveMode,now):index===1?await refreshSubscription(env,row.item_id,liveMode,now):await refreshDocument(env,row.item_id,liveMode,now);if(result.status==='unknown')issue='unavailable';else if(result.status==='not_confirmed'&&!(index===2&&result.sent))issue='evidence_mismatch';else if(result.status==='superseded')issue='superseded'}catch{issue='unavailable'}
  if(issue)errors++;
  // Releasing is conditional on the original lease so a stale run cannot
  // reschedule a row that was acquired by a newer run.
  // Refresh before the 15-minute evidence expiry, leaving time for a later
  // cron invocation if a request is delayed or another row has the lease.
  await env.DB.prepare(`UPDATE ${type.table} SET next_check_at=?,lock_until=0,last_attempt=?,last_error=? WHERE ${type.id}=? AND live_mode=? AND lock_until=?`).bind(now+600,now,issue,row.item_id,mode,row.lock_until).run();
  checked++;
 }
 return {checked,errors};
}
