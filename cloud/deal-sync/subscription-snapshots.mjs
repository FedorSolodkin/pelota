import {fetchSubscription,fetchTransaction} from './ghl-read.mjs';
import {confirmedAiSubscription} from './subscription-proof.mjs';
export async function refreshSubscriptionSnapshot(env,id,liveMode,now){
 if(typeof liveMode!=='boolean'||!Number.isInteger(now)||typeof id!=='string'||!/^[a-zA-Z0-9_-]{1,100}$/.test(id))throw Error('invalid refresh input');
 const db=env.DB;
 const row=await db.prepare("UPDATE subscription_snapshots SET revision=revision+1,status='unknown',checked_at=NULL WHERE subscription_id=? AND live_mode=? AND (last_error IS NULL OR last_error<>'binding_changed') RETURNING *").bind(id,Number(liveMode)).first();
 if(!row)throw Error('binding not found');
 let status='unknown';try{const [sub,tx]=await Promise.all([fetchSubscription(env,row.subscription_id),fetchTransaction(env,row.transaction_id)]);status=confirmedAiSubscription(sub,tx,row,{locationId:env.HIGHLEVEL_LOCATION_ID,liveMode})?'confirmed':'not_confirmed'}catch{}
 const result=await db.prepare('UPDATE subscription_snapshots SET status=?,checked_at=? WHERE subscription_id=? AND live_mode=? AND revision=?').bind(status,now,id,Number(liveMode),row.revision).run();
 return {status:result.meta.changes?status:'superseded'};
}
export function currentSubscriptionEvidence(rows,{dealId,contactId,packageType,now,maxAge=900,liveMode=true}){
 if(!dealId||!contactId||!['ai','webai'].includes(packageType)||!Number.isInteger(now)||!Number.isInteger(maxAge)||maxAge<=0||typeof liveMode!=='boolean')throw Error('invalid evidence scope');
 const mode=Number(liveMode);
 const cents={ai:49900,webai:44900}[packageType];
 return rows.some(r=>r.deal_id===dealId&&r.contact_id===contactId&&r.package_type===packageType&&r.amount_cents===cents&&r.live_mode===mode&&r.status==='confirmed'&&r.last_error==null&&Number.isInteger(r.checked_at)&&r.checked_at<=now&&now-r.checked_at<=maxAge);
}
