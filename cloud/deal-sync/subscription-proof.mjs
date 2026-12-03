import {isUsd,matchesUsdAmount} from './money.mjs';
// Requires separately verified mapping of this deal to the actual subscription
// and first paid transaction. Trial or an active subscription alone is not payment.
export function confirmedAiSubscription(subscription,transaction,binding,{locationId,liveMode}){
 if(!subscription||!transaction||!binding||typeof liveMode!=='boolean'||!locationId)return false;
 const amount={webai:44900,ai:49900}[binding.package_type];
 if(!amount||binding.amount_cents!==amount||!binding.subscription_id||!binding.transaction_id||!binding.provider_subscription_id||!binding.contact_id||!binding.deal_id)return false;
 const matches=x=>x.altType==='location'&&x.altId===locationId&&x.contactId===binding.contact_id&&x.liveMode===liveMode&&isUsd(x.currency);
 return Boolean(matches(subscription)&&subscription._id===binding.subscription_id&&subscription.subscriptionId===binding.provider_subscription_id&&subscription.status==='active'&&!subscription.canceledAt&&matchesUsdAmount(subscription.amount,amount)&&matches(transaction)&&transaction._id===binding.transaction_id&&transaction.subscriptionId===binding.provider_subscription_id&&transaction.status==='succeeded'&&matchesUsdAmount(transaction.amount,amount)&&typeof transaction.amountRefunded==='number'&&Number.isFinite(transaction.amountRefunded)&&transaction.amountRefunded===0);
}
