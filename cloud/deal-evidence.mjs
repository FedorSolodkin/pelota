// Read-only indicators from GHL contact tags; a tag is not proof of a payment or signature.
const website=[
 ['peloni-stage-contract-sent','Метка: договор отправлен'],
 ['peloni-stage-contract-signed','Метка: договор подписан — проверьте документ'],
 ['peloni-deposit-paid','Метка: предоплата — проверьте платёж'],
 ['peloni-stage-in-development','Метка: сайт в разработке'],
 ['peloni-stage-site-ready','Метка: сайт готов'],
 ['peloni-final-paid','Метка: остаток оплачен — проверьте платёж'],
 ['peloni-full-paid','Метка: полная оплата — проверьте платёж']
];
const ai=[
 ['peloni-ai-trial-started','Метка: запуск AI Trial — проверьте связь со сделкой'],
 ['peloni-stage-ai-continue','Метка: продолжение AI'],
 ['peloni-ai-auth-sent','Метка: согласие на AI отправлено'],
 ['peloni-ai-consent-signed','Метка: согласие на AI подписано — проверьте документ'],
 ['peloni-stage-ai-consent-signed','Метка: этап подписания согласия на AI'],
 ['peloni-ai-billing-sent','Метка: выставлен счёт за AI — проверьте оплату'],
 ['peloni-ai-trial-cancelled','Метка: AI Trial отменён'],
 ['peloni-stage-declined','Метка: отказ от AI']
];
export function evidence(contact){
 const tags=new Set((Array.isArray(contact.tags)?contact.tags:[]).filter(x=>typeof x==='string').map(x=>x.toLowerCase()));
 const pick=items=>items.filter(([tag])=>tags.has(tag)).map(([tag,label])=>({tag,label}));
 const emailStatus=contact.dndSettings?.Email?.status;
 const emailBlocked=contact.dnd===true||emailStatus==='active'||emailStatus==='permanent'||tags.has('peloni-email-dnd');
 return {website:pick(website),ai:pick(ai),emailBlocked,emailPresent:!!String(contact.email||'').trim(),trialTagKnown:true};
}
