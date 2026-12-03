// A pure reducer only. It accepts events already authenticated and verified upstream.
// This module must not be used as evidence that an unverified webhook or tag is a payment.
export const eventTypes=new Set(['binding_reset','website_agreed','website_approved','contract_sent','contract_signed','deposit_paid','full_paid','final_invoice_sent','final_paid','site_delivered','site_delivery_revoked','ai_trial_started','ai_auth_sent','ai_consent_signed','ai_subscription_paid','ai_declined','ai_continue_approved','payment_failed','payment_issue_cleared','subscription_cancelled','email_dnd','email_dnd_cleared']);
const WEB_ORDER=['none','agreed','contract_sent','contract_signed','deposit_paid','in_development','site_ready','final_paid','delivered'];
const AI_ORDER=['none','trial','auth_sent','consent_signed','subscription_paid'];
const initial=()=>({website:'none',ai:'none',websitePaid:false,siteDelivered:false,aiPaid:false,aiDeclined:false,paymentIssue:false,subscriptionCancelled:false,emailDnd:false,seen:[]});
export const initialDealState=initial;
function later(current,next,order){const a=order.indexOf(current),b=order.indexOf(next);if(a<0||b<0)throw Error('unknown stage');return b>a?next:current}
export function applyEvent(previous,event){
 if(!event||typeof event.event_id!=='string'||!event.event_id.trim()||event.event_id.length>200||!eventTypes.has(event.event)||!Number.isFinite(Date.parse(event.occurred_at)))throw Error('invalid event');
 const state=structuredClone(previous||initial());if(state.seen.includes(event.event_id))return {state,duplicate:true};
 switch(event.event){
  case 'website_agreed':state.website=later(state.website,'agreed',WEB_ORDER);break;
  case 'website_approved':state.website=later(state.website,'site_ready',WEB_ORDER);break;
  case 'contract_sent':state.website=later(state.website,'contract_sent',WEB_ORDER);break;
  case 'contract_signed':state.website=later(state.website,'contract_signed',WEB_ORDER);break;
  case 'deposit_paid':state.website=later(state.website,'in_development',WEB_ORDER);break;
  case 'full_paid':state.websitePaid=true;state.website=later(state.website,'final_paid',WEB_ORDER);break;
  case 'final_invoice_sent':state.website=later(state.website,'site_ready',WEB_ORDER);break;
  case 'final_paid':state.websitePaid=true;state.website=later(state.website,'final_paid',WEB_ORDER);break;
  case 'site_delivered':state.siteDelivered=true;state.website=later(state.website,'delivered',WEB_ORDER);break;
  case 'site_delivery_revoked':state.siteDelivered=false;if(state.website==='delivered')state.website='none';break;
  case 'ai_trial_started':state.ai=later(state.ai,'trial',AI_ORDER);break;
  case 'ai_auth_sent':state.ai=later(state.ai,'auth_sent',AI_ORDER);break;
  case 'ai_consent_signed':state.ai=later(state.ai,'consent_signed',AI_ORDER);break;
  case 'ai_subscription_paid':state.aiPaid=true;state.ai=later(state.ai,'subscription_paid',AI_ORDER);break;
  case 'ai_declined':state.aiDeclined=true;break;
  case 'ai_continue_approved':state.aiDeclined=false;break;
  case 'payment_failed':state.paymentIssue=true;break;
  case 'payment_issue_cleared':state.paymentIssue=false;break;
  case 'subscription_cancelled':state.subscriptionCancelled=true;break;
  case 'email_dnd':state.emailDnd=true;break;
  case 'email_dnd_cleared':state.emailDnd=false;break;
 }
 state.seen.push(event.event_id);return {state,duplicate:false};
}
export function dealComplete(state,packageType){
 // Conflicting or unavailable bindings must not be hidden by another fresh
 // confirmation for the same stream. A reviewer must resolve the uncertainty.
 const webDone=state.websitePaid&&state.siteDelivered&&!state.paymentUnverified;
 const aiDone=state.aiPaid&&!state.aiDeclined&&!state.subscriptionCancelled&&!state.subscriptionUnverified;
 if(packageType==='website')return webDone;
 if(packageType==='webai')return webDone&&aiDone;
 if(packageType==='ai')return aiDone;
 return false;
}
