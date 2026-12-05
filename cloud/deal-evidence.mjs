// Read-only indicators from GHL contact tags; a tag is not proof of a payment or signature.
const website=[
 ['peloni-stage-contract-sent',"Tag: contract sent"],
 ['peloni-stage-contract-signed',"Label: the contract has been signed - check the document"],
 ['peloni-deposit-paid',"Tag: prepayment - check payment"],
 ['peloni-stage-in-development',"Tag: site under development"],
 ['peloni-stage-site-ready',"Tag: site ready"],
 ['peloni-final-paid',"Tag: balance paid - check payment"],
 ['peloni-full-paid',"Tag: full payment - check payment"]
];
const ai=[
 ['peloni-ai-trial-started',"Tag: AI trial started — verify it belongs to this deal"],
 ['peloni-stage-ai-continue',"Label: continuation of AI"],
 ['peloni-ai-auth-sent',"Label: AI consent submitted"],
 ['peloni-ai-consent-signed',"Label: AI consent signed - check document"],
 ['peloni-stage-ai-consent-signed',"Tag: stage of signing consent to AI"],
 ['peloni-ai-billing-sent',"Tag: AI invoiced - check payment"],
 ['peloni-ai-trial-cancelled',"Tag: AI Trial canceled"],
 ['peloni-stage-declined',"Tag: AI rejection"]
];
export function evidence(contact){
 const tags=new Set((Array.isArray(contact.tags)?contact.tags:[]).filter(x=>typeof x==='string').map(x=>x.toLowerCase()));
 const pick=items=>items.filter(([tag])=>tags.has(tag)).map(([tag,label])=>({tag,label}));
 const emailStatus=contact.dndSettings?.Email?.status;
 const emailBlocked=contact.dnd===true||emailStatus==='active'||emailStatus==='permanent'||tags.has('peloni-email-dnd');
 return {website:pick(website),ai:pick(ai),emailBlocked,emailPresent:!!String(contact.email||'').trim(),trialTagKnown:true};
}
