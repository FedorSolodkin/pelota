// Strict proof adapter. The caller must fetch the invoice from the authenticated
// HighLevel API and supply an independently verified invoice-to-deal binding.
// This function never infers a binding from a tag, email, amount, or name.
import {isUsd,matchesUsdAmount} from './money.mjs';
const kinds=new Set(['deposit_paid','final_paid','full_paid','ai_paid']);
const expectedAmounts={website:{deposit_paid:19675,final_paid:59025,full_paid:78700},webai:{deposit_paid:24925,final_paid:74775}};
export function expectedInvoiceAmount(packageType,event){return expectedAmounts[packageType]?.[event]??null}
// AI billing (OPS-08) uses HighLevel recurring invoices, not payment
// subscriptions. The first paid monthly invoice proves the AI was paid for.
const aiAmounts={webai:44900,ai:49900};
export function aiInvoiceAmount(packageType){return aiAmounts[packageType]??null}
export function bindingAmount(packageType,event){return event==='ai_paid'?aiInvoiceAmount(packageType):expectedInvoiceAmount(packageType,event)}
export function verifiedInvoiceEvent(invoice,binding,{locationId,liveMode}){
 if(!invoice||!binding||typeof locationId!=='string'||typeof liveMode!=='boolean')return null;
 if(!kinds.has(binding.event)||!['website','webai','ai'].includes(binding.package_type))return null;
 if(bindingAmount(binding.package_type,binding.event)!==binding.amount_cents)return null;
 if(typeof binding.invoice_id!=='string'||!binding.invoice_id||invoice._id!==binding.invoice_id)return null;
 if(typeof binding.contact_id!=='string'||!binding.contact_id||invoice.contactDetails?.id!==binding.contact_id)return null;
 if(invoice.altType!=='location'||invoice.altId!==locationId||invoice.liveMode!==liveMode)return null;
 if(invoice.status!=='paid'||!isUsd(invoice.currency)||!Number.isSafeInteger(binding.amount_cents)||binding.amount_cents<=0)return null;
 const paid=invoice.amountPaid,total=invoice.total,due=invoice.amountDue;
 if(!Number.isFinite(paid)||!Number.isFinite(total)||!Number.isFinite(due))return null;
 if(!matchesUsdAmount(paid,binding.amount_cents)||!matchesUsdAmount(total,binding.amount_cents)||due!==0)return null;
 if(typeof invoice.updatedAt!=='string'||!Number.isFinite(Date.parse(invoice.updatedAt)))return null;
 return {event_id:'invoice:'+invoice._id+':'+binding.event,contact_id:binding.contact_id,event:binding.event,occurred_at:new Date(invoice.updatedAt).toISOString()};
}
