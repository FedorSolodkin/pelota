// Validation and preview only. No network request or real tag mutation occurs here.
const tags={website_agreed:'peloni-deal-website-agreed',webai_agreed:'peloni-deal-webai-agreed',website_approved:'peloni-website-approved',ai_continue:'peloni-ai-continue-yes',ai_decline:'peloni-ai-continue-no',ai_off_confirmed:'peloni-ai-off-confirmed'};
const packages={website_agreed:['website'],webai_agreed:['webai'],website_approved:['website','webai'],ai_continue:['webai','ai'],ai_decline:['webai','ai'],ai_off_confirmed:['webai','ai']};
// Verified in HighLevel (location Peloni Digital) on 2026-12-03 by reading the
// workflow builders. Status of each workflow can change; re-check before enabling.
//  peloni-deal-website-agreed / -webai-agreed -> OPS-01: if no peloni-csa-sent, sends the Client Service Agreement, then tags.
//  peloni-website-approved -> OPS-04: unless peloni-inv75-sent, sends the 75% final invoice ($590.25 website / $747.75 website+AI), then tags.
//  peloni-ai-continue-yes -> OPS-07: unless peloni-ai-auth-sent, sends the AI Subscription Authorization, then tags.
//  peloni-ai-continue-no -> OPS-10: tags AI trial cancelled + stage declined, creates a staff task to turn AI off.
//  peloni-ai-off-confirmed -> AI-13S (published): immediately emails the client Email 13, no duplicate guard.
const effects={website_agreed:'OPS-01: отправка клиенту договора Client Service Agreement',webai_agreed:'OPS-01: отправка клиенту договора Client Service Agreement',website_approved:'OPS-04: отправка клиенту счёта на 75% ($590.25 сайт / $747.75 сайт + AI)',ai_continue:'OPS-07: отправка клиенту соглашения AI Subscription Authorization',ai_decline:'OPS-10: отмена AI Trial и задача сотруднику на отключение AI',ai_off_confirmed:'AI-13S: сразу отправляет клиенту письмо Email 13 об отключении AI'};
export function previewAction(client,contact,action){
 if(!Object.hasOwn(tags,action))throw Error('Неизвестное действие');
 if(!client?.highlevel_id||!contact?.id||contact.id!==client.highlevel_id)throw Error('Нет подтверждённой привязки контакта');
 if(!packages[action].includes(client.package_type))throw Error('Пакет не соответствует действию');
 const email=String(contact.email||'').trim();if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw Error('В HighLevel не указан корректный email');
 if(!String(contact.firstName||'').trim()||!String(contact.lastName||'').trim())throw Error('В HighLevel нужны имя и фамилия');
 const dnd=contact.dndSettings?.Email?.status;
 if(contact.dndSettings!==undefined&&contact.dndSettings!==null&&(typeof contact.dndSettings!=='object'||Array.isArray(contact.dndSettings)))throw Error('Не удалось проверить статус DND');
 if(contact.dndSettings?.Email!==undefined&&(contact.dndSettings.Email===null||typeof contact.dndSettings.Email!=='object'||Array.isArray(contact.dndSettings.Email)||typeof dnd!=='string'))throw Error('Не удалось проверить статус DND');
 if(contact.dnd!==false||dnd!==undefined&&dnd!=='inactive')throw Error('Отправка на email ограничена или статус DND неизвестен в HighLevel');
 if(!Array.isArray(contact.tags)||contact.tags.some(x=>typeof x!=='string'))throw Error('Не удалось проверить метки HighLevel');
 const existing=new Set(contact.tags.map(x=>x.trim().toLowerCase()));
 if(existing.has('peloni-email-dnd'))throw Error('Отправка на email ограничена меткой в HighLevel');
 if(action==='website_agreed'&&existing.has('peloni-deal-webai-agreed')||action==='webai_agreed'&&existing.has('peloni-deal-website-agreed'))throw Error('В HighLevel уже выбран другой пакет');
 if(action==='ai_continue'&&existing.has('peloni-ai-continue-no')||action==='ai_decline'&&existing.has('peloni-ai-continue-yes'))throw Error('Противоречащее решение уже отмечено в HighLevel');
 return {tag:tags[action],alreadyPresent:existing.has(tags[action]),effect:effects[action],recipient:email,requiresConfirmation:true};
}
