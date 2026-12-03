import {test} from 'node:test';
import assert from 'node:assert/strict';
import {verifiedInvoiceEvent} from '../deal-sync/invoice-proof.mjs';
const binding={invoice_id:'inv1',contact_id:'contact1',event:'deposit_paid',package_type:'webai',amount_cents:24925};
const invoice={_id:'inv1',contactDetails:{id:'contact1'},altType:'location',altId:'loc',liveMode:false,status:'paid',currency:'USD',amountPaid:249.25,total:249.25,amountDue:0,updatedAt:'2026-12-03T00:00:00Z'};
const opts={locationId:'loc',liveMode:false};
test('invoice proof requires an exact independently bound test invoice',()=>{
 assert.equal(verifiedInvoiceEvent(invoice,binding,opts).event,'deposit_paid');
 assert.equal(verifiedInvoiceEvent({...invoice,currency:'usd'},binding,opts).event,'deposit_paid');
 for(const change of [{amountPaid:249.254},{total:249.254},{amountDue:0.001}])assert.equal(verifiedInvoiceEvent({...invoice,...change},binding,opts),null);
 for(const change of [{_id:'other'},{contactDetails:{id:'other'}},{altId:'other'},{liveMode:true},{status:'partially_paid'},{currency:'EUR'},{amountPaid:1},{total:250},{amountDue:1},{updatedAt:'invalid'}])assert.equal(verifiedInvoiceEvent({...invoice,...change},binding,opts),null);
 for(const change of [{invoice_id:'other'},{contact_id:'other'},{event:'ai_subscription_paid'},{package_type:'ai'},{amount_cents:1}])assert.equal(verifiedInvoiceEvent(invoice,{...binding,...change},opts),null);
 assert.equal(verifiedInvoiceEvent({...invoice,amountPaid:1,total:1},{...binding,amount_cents:100},opts),null);
});
