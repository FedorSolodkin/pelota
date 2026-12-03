import {test} from 'node:test';
import assert from 'node:assert/strict';
import {confirmedAiSubscription} from '../deal-sync/subscription-proof.mjs';
test('AI payment requires an active bound subscription and paid unrefunded transaction',()=>{
 const binding={deal_id:'d',contact_id:'c',package_type:'webai',amount_cents:44900,subscription_id:'s',provider_subscription_id:'sub_1',transaction_id:'t'},options={locationId:'loc',liveMode:false};
 const common={altType:'location',altId:'loc',contactId:'c',liveMode:false,currency:'USD'};
 const sub={...common,_id:'s',subscriptionId:'sub_1',status:'active',amount:449};
 const tx={...common,_id:'t',subscriptionId:'sub_1',status:'succeeded',amount:449,amountRefunded:0};
 assert.equal(confirmedAiSubscription(sub,tx,binding,options),true);
 for(const c of [{status:'canceled'},{canceledAt:'2026-01-01'},{amount:499},{amount:449.004},{liveMode:true},{subscriptionId:'other'},{contactId:'other'}])assert.equal(confirmedAiSubscription({...sub,...c},tx,binding,options),false);
 for(const c of [{status:'failed'},{amount:0},{amount:449.004},{amountRefunded:1},{amountRefunded:undefined},{subscriptionId:'other'},{liveMode:true}])assert.equal(confirmedAiSubscription(sub,{...tx,...c},binding,options),false);
});
