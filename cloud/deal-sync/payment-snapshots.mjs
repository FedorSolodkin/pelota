import {fetchInvoice,fetchTransaction} from './ghl-read.mjs';
import {verifiedInvoiceEvent,expectedInvoiceAmount,aiInvoiceAmount} from './invoice-proof.mjs';
import {isUsd,matchesUsdAmount} from './money.mjs';
// Only a previously and independently checked invoice-to-transaction binding is accepted.
// A missing refund field is unknown, not proof of zero refunds.
export function transactionMatches(tx,binding,{locationId,liveMode}){
 return Boolean(tx&&tx._id===binding.transaction_id&&tx.entityType==='invoice'&&tx.entityId===binding.invoice_id&&tx.entitySource?.type==='invoice'&&tx.entitySource?.id===binding.invoice_id&&tx.contactId===binding.contact_id&&tx.altType==='location'&&tx.altId===locationId&&tx.liveMode===liveMode&&tx.status==='succeeded'&&isUsd(tx.currency)&&matchesUsdAmount(tx.amount,binding.amount_cents)&&typeof tx.amountRefunded==='number'&&Number.isFinite(tx.amountRefunded)&&tx.amountRefunded===0);
}
export async function refreshPaymentSnapshot(env,invoiceId,liveMode,now){
 if(typeof liveMode!=='boolean'||!Number.isInteger(now)||typeof invoiceId!=='string'||!/^[a-zA-Z0-9_-]{1,100}$/.test(invoiceId))throw Error('invalid refresh input');
 const db=env.DB;
 // Clearing first fails closed on timeout or worker crash. Revision prevents a
 // slow older request from overwriting a newer observation.
 const row=await db.prepare("UPDATE payment_snapshots SET revision=revision+1,status='unknown',checked_at=NULL WHERE invoice_id=? AND live_mode=? AND (last_error IS NULL OR last_error<>'binding_changed') RETURNING *").bind(invoiceId,Number(liveMode)).first();
 if(!row)throw Error('binding not found');
 let status='unknown';
 try{
  const [invoice,tx]=await Promise.all([fetchInvoice(env,row.invoice_id),fetchTransaction(env,row.transaction_id)]);
  status=verifiedInvoiceEvent(invoice,row,{locationId:env.HIGHLEVEL_LOCATION_ID,liveMode})&&transactionMatches(tx,row,{locationId:env.HIGHLEVEL_LOCATION_ID,liveMode})?'confirmed':'not_confirmed';
 }catch{
  // The pending snapshot remains unknown; do not retain prior confirmation.
 }
 const result=await db.prepare('UPDATE payment_snapshots SET status=?,checked_at=? WHERE invoice_id=? AND live_mode=? AND revision=?').bind(status,now,invoiceId,Number(liveMode),row.revision).run();
 return {status:result.meta.changes?status:'superseded'};
}
// A stale, failed, in-flight, or test observation must never prove a live payment.
export function currentPaymentEvidence(rows,{dealId,contactId,packageType,now,maxAge=900,liveMode=true}){
 if(!dealId||!contactId||!['website','webai'].includes(packageType)||!Number.isInteger(now)||!Number.isInteger(maxAge)||maxAge<=0||typeof liveMode!=='boolean')throw Error('invalid evidence scope');
 const mode=Number(liveMode);
 const active=rows.filter(r=>r.deal_id===dealId&&r.contact_id===contactId&&r.package_type===packageType&&expectedInvoiceAmount(packageType,r.event)!==null&&r.amount_cents===expectedInvoiceAmount(packageType,r.event)&&r.live_mode===mode&&r.status==='confirmed'&&r.last_error==null&&Number.isInteger(r.checked_at)&&r.checked_at<=now&&now-r.checked_at<=maxAge);
 const fullPaid=active.some(r=>r.event==='full_paid');
 const depositPaid=active.some(r=>r.event==='deposit_paid');
 const finalPaid=active.some(r=>r.event==='final_paid');
 // A paid 75% invoice alone says nothing about whether the 25% was paid.
 return {depositPaid:depositPaid||fullPaid,finalPaid,websitePaid:fullPaid||(depositPaid&&finalPaid)};
}

// The first paid monthly AI invoice (OPS-08), bound to this deal and package.
export function currentAiInvoiceEvidence(rows,{dealId,contactId,packageType,now,maxAge=900,liveMode=true}){
 if(!dealId||!contactId||!['webai','ai'].includes(packageType)||!Number.isInteger(now)||typeof liveMode!=='boolean')throw Error('invalid evidence scope');
 const amount=aiInvoiceAmount(packageType),mode=Number(liveMode);
 return rows.some(r=>r.deal_id===dealId&&r.contact_id===contactId&&r.package_type===packageType&&r.event==='ai_paid'&&r.amount_cents===amount&&r.live_mode===mode&&r.status==='confirmed'&&r.last_error==null&&Number.isInteger(r.checked_at)&&r.checked_at<=now&&now-r.checked_at<=maxAge);
}
