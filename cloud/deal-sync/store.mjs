import {applyEvent,eventTypes,initialDealState} from './model.mjs';
import {currentPaymentEvidence,currentAiInvoiceEvidence} from './payment-snapshots.mjs';
import {currentSubscriptionEvidence} from './subscription-snapshots.mjs';
import {currentDocumentEvidence,documentNeedsReview} from './document-snapshots.mjs';
const hex=bytes=>Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('');
export async function eventFingerprint(event){const bytes=new TextEncoder().encode(JSON.stringify([event.deal_id,event.contact_id,event.event,event.occurred_at]));return hex(await crypto.subtle.digest('SHA-256',bytes));}
function validate(source,e){
 if(typeof source!=='string'||!/^[-a-z0-9_]{1,30}$/.test(source))throw Error('invalid source');
 if(e?.event==='binding_reset'&&source!=='crm_binding')throw Error('invalid source');
 if(!e||typeof e.event_id!=='string'||!e.event_id.trim()||e.event_id.length>200||typeof e.deal_id!=='string'||!/^[A-Za-z0-9_-]{1,100}$/.test(e.deal_id)||typeof e.contact_id!=='string'||!/^[A-Za-z0-9_-]{1,100}$/.test(e.contact_id)||!eventTypes.has(e.event)||typeof e.occurred_at!=='string'||!Number.isFinite(Date.parse(e.occurred_at)))throw Error('invalid event');
}
// Caller MUST authenticate and verify the source and verify the event against GHL before this function.
export async function recordVerified(db,source,event,now){
 validate(source,event);event={...event,occurred_at:new Date(event.occurred_at).toISOString()};const hash=await eventFingerprint(event);
 const res=await db.prepare('INSERT OR IGNORE INTO deal_sync_events(source,event_id,deal_id,contact_id,event,occurred_at,payload_hash,received_at) VALUES(?,?,?,?,?,?,?,?)').bind(source,event.event_id,event.deal_id,event.contact_id,event.event,event.occurred_at,hash,now).run();
 const row=await db.prepare('SELECT payload_hash FROM deal_sync_events WHERE source=? AND event_id=?').bind(source,event.event_id).first();
 if(!row||row.payload_hash!==hash)throw Error('event id collision');
 return {duplicate:!res.meta.changes};
}
export async function projectContact(db,contactId,scope={}){
 if(!/^[A-Za-z0-9_-]{1,100}$/.test(contactId)||typeof scope.dealId!=='string'||!/^[A-Za-z0-9_-]{1,100}$/.test(scope.dealId))throw Error('invalid deal or contact');
 // A missing package cannot establish which product streams belong to the deal.
 // Keep the unscoped projection available to internal callers, but do not expose
 // either stream when a caller explicitly supplies an unset or invalid package.
 if(scope.packageType!==undefined&&!['website','webai','ai'].includes(scope.packageType))return null;
 // Live evidence by default; a staging deployment may explicitly read test-mode records only.
 const liveMode=scope.liveMode===undefined?true:scope.liveMode;if(typeof liveMode!=='boolean')throw Error('invalid evidence mode');const mode=Number(liveMode);
 const rows=await db.prepare('SELECT source,event_id,event,occurred_at,received_at FROM deal_sync_events WHERE deal_id=? AND contact_id=? ORDER BY occurred_at,source,event_id').bind(scope.dealId,contactId).all();
 // The database has already deduplicated (source, event_id). Use a short,
 // unique projection-local identity so a valid 200-character ID stays valid.
 const reset=rows.results.filter(row=>row.event==='binding_reset').at(-1)?.occurred_at;
 let state=reset?initialDealState():null,delivery=false;for(const [index,row] of rows.results.entries()){
  // Events from an earlier contact/package binding cannot establish the new
  // deal state, even if a contact is later selected again.
  if(row.event==='binding_reset'||(reset&&(row.occurred_at<=reset||row.received_at<=Date.parse(reset)/1000)))continue;
  // Payment is derived only from fresh, bound snapshots, never an old event.
  if(['contract_signed','ai_consent_signed','deposit_paid','final_paid','full_paid','ai_subscription_paid','subscription_cancelled'].includes(row.event))continue;
  if(scope.packageType==='ai'&&['website_agreed','website_approved','contract_sent','final_invoice_sent','site_delivered','site_delivery_revoked'].includes(row.event))continue;
  if(scope.packageType==='website'&&['ai_trial_started','ai_auth_sent','ai_declined','ai_continue_approved'].includes(row.event))continue;
  if(row.event==='site_delivered'||row.event==='site_delivery_revoked'){delivery=row.event==='site_delivered';if(!state)state=initialDealState();continue}
  state=applyEvent(state,{event_id:String(index),event:row.event,occurred_at:row.occurred_at}).state;
 }
 if(scope.dealId&&['website','webai'].includes(scope.packageType)&&Number.isInteger(scope.now)){
  const result=await db.prepare('SELECT deal_id,contact_id,package_type,event,amount_cents,live_mode,status,checked_at,last_error FROM payment_snapshots WHERE deal_id=? AND contact_id=?').bind(scope.dealId,contactId).all();
  const relevant=result.results.filter(x=>x.package_type===scope.packageType&&x.live_mode===mode&&x.event!=='ai_paid');
  const payment=currentPaymentEvidence(relevant,{dealId:scope.dealId,contactId,packageType:scope.packageType,now:scope.now,liveMode});
  if(relevant.length&&!state)state=initialDealState();
  if(state){
   const stamp=new Date(scope.now*1000).toISOString();
   if(payment.depositPaid)state=applyEvent(state,{event_id:'snapshot:deposit',event:'deposit_paid',occurred_at:stamp}).state;
   if(payment.websitePaid)state=applyEvent(state,{event_id:'snapshot:final',event:'final_paid',occurred_at:stamp}).state;
   state.paymentUnverified=relevant.some(x=>{const p=currentPaymentEvidence([x],{dealId:scope.dealId,contactId,packageType:scope.packageType,now:scope.now,liveMode});return !p.depositPaid&&!p.finalPaid});
   state.confirmedDeposit=payment.depositPaid&&!state.paymentUnverified;state.confirmedWebsitePayment=payment.websitePaid&&!state.paymentUnverified;
  }
 }
 if(scope.dealId&&['ai','webai'].includes(scope.packageType)&&Number.isInteger(scope.now)){
  const result=await db.prepare('SELECT deal_id,contact_id,package_type,amount_cents,live_mode,status,checked_at,last_error FROM subscription_snapshots WHERE deal_id=? AND contact_id=?').bind(scope.dealId,contactId).all();
  const relevant=result.results.filter(x=>x.package_type===scope.packageType&&x.live_mode===mode);
  const details={dealId:scope.dealId,contactId,packageType:scope.packageType,now:scope.now,liveMode};
  const invoices=(await db.prepare("SELECT deal_id,contact_id,package_type,event,amount_cents,live_mode,status,checked_at,last_error FROM payment_snapshots WHERE deal_id=? AND contact_id=? AND event='ai_paid'").bind(scope.dealId,contactId).all()).results.filter(x=>x.package_type===scope.packageType&&x.live_mode===mode);
  // Either a verified payment subscription or a verified monthly AI invoice.
  const paid=currentSubscriptionEvidence(relevant,details)||currentAiInvoiceEvidence(invoices,details);
  if((relevant.length||invoices.length)&&!state)state=initialDealState();
  if(state){
   if(paid)state=applyEvent(state,{event_id:'snapshot:ai',event:'ai_subscription_paid',occurred_at:new Date(scope.now*1000).toISOString()}).state;
   state.subscriptionUnverified=relevant.some(x=>!currentSubscriptionEvidence([x],details))||invoices.some(x=>!currentAiInvoiceEvidence([x],details));
   state.confirmedAiSubscription=paid&&!state.subscriptionUnverified;
  }
 }
 if(scope.dealId&&['website','ai','webai'].includes(scope.packageType)&&Number.isInteger(scope.now)){
  const result=await db.prepare('SELECT deal_id,contact_id,package_type,kind,live_mode,status,sent,checked_at,last_error FROM document_snapshots WHERE deal_id=? AND contact_id=?').bind(scope.dealId,contactId).all();
  const relevant=result.results.filter(x=>x.package_type===scope.packageType&&x.live_mode===mode);
  const details={dealId:scope.dealId,contactId,packageType:scope.packageType,now:scope.now,liveMode},evidence=currentDocumentEvidence(relevant,details);
  if(relevant.length&&!state)state=initialDealState();
  if(state){const stamp=new Date(scope.now*1000).toISOString();
   if(evidence.contractSent)state=applyEvent(state,{event_id:'snapshot:sent',event:'contract_sent',occurred_at:stamp}).state;
   if(evidence.contractSigned)state=applyEvent(state,{event_id:'snapshot:csa',event:'contract_signed',occurred_at:stamp}).state;
   if(evidence.aiConsentSigned)state=applyEvent(state,{event_id:'snapshot:consent',event:'ai_consent_signed',occurred_at:stamp}).state;
   state.documentsUnverified=relevant.some(x=>documentNeedsReview(x,details));
   state.confirmedContractSent=evidence.contractSent;state.confirmedContractSignature=evidence.contractSigned&&!state.documentsUnverified;state.confirmedAiConsent=evidence.aiConsentSigned&&!state.documentsUnverified;
  }
 }
 if(delivery&&state)state=applyEvent(state,{event_id:'projection:delivery',event:'site_delivered',occurred_at:new Date(0).toISOString()}).state;
 return state;
}
