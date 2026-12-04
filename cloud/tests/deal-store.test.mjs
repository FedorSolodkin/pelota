import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {recordVerified,projectContact} from '../deal-sync/store.mjs';
import {dealComplete} from '../deal-sync/model.mjs';
const sql=new DatabaseSync(':memory:');sql.exec(readFileSync(new URL('../deal-sync/schema.sql',import.meta.url),'utf8'));
sql.exec(readFileSync(new URL('../deal-sync/payment-snapshots.sql',import.meta.url),'utf8'));
sql.exec(readFileSync(new URL('../deal-sync/subscription-snapshots.sql',import.meta.url),'utf8'));
sql.exec(readFileSync(new URL('../deal-sync/document-snapshots.sql',import.meta.url),'utf8'));
const db={prepare(q){const stmt=sql.prepare(q);return {bind(...v){return {async first(){return stmt.get(...v)||null},async all(){return {results:stmt.all(...v)}},async run(){return {meta:{changes:Number(stmt.run(...v).changes)}}}}}}}};
const e=(id,name,contact='c1')=>({event_id:id,deal_id:'d',contact_id:contact,event:name,occurred_at:'2026-12-03T00:00:00Z'});
test('persistent replay deduplication rejects conflicting event ids and separates contacts',async()=>{
 assert.equal((await recordVerified(db,'ghl',e('1','deposit_paid'),1)).duplicate,false);
 assert.equal((await recordVerified(db,'ghl',e('1','deposit_paid'),2)).duplicate,true);
 await assert.rejects(recordVerified(db,'ghl',e('1','final_paid'),3),/collision/);
 await recordVerified(db,'ghl',e('2','ai_trial_started'),4);
 await recordVerified(db,'ghl',e('3','final_paid','c2'),5);
 const c1=await projectContact(db,'c1',{dealId:'d'}),c2=await projectContact(db,'c2',{dealId:'d'});
 assert.equal(c1.website,'none');assert.equal(c1.ai,'trial');assert.equal(c1.websitePaid,false);
 assert.equal(c2,null);
});
test('invalid events never enter the event log',async()=>{
 await assert.rejects(recordVerified(db,'ghl',{...e('4','final_paid'),contact_id:'../bad'},1));
 assert.equal(sql.prepare('SELECT COUNT(*) n FROM deal_sync_events').get().n,3);
});
test('projection handles maximum-length IDs and identical IDs from different sources',async()=>{
 const id='x'.repeat(200);
 await recordVerified(db,'first',e(id,'contract_sent','long'),1);
 await recordVerified(db,'second',e(id,'ai_trial_started','long'),2);
 const state=await projectContact(db,'long',{dealId:'d'});
 assert.equal(state.website,'contract_sent');
 assert.equal(state.ai,'trial');
});
test('equivalent timestamps deduplicate and are stored in UTC',async()=>{
 const value={...e('tz','ai_trial_started','tz-contact'),occurred_at:'2026-12-03T05:00:00+05:00'};
 assert.equal((await recordVerified(db,'ghl',value,1)).duplicate,false);
 assert.equal((await recordVerified(db,'ghl',{...value,occurred_at:'2026-12-03T00:00:00Z'},2)).duplicate,true);
 assert.equal(sql.prepare("SELECT occurred_at FROM deal_sync_events WHERE event_id='tz'").get().occurred_at,'2026-12-03T00:00:00.000Z');
});
test('one contact cannot carry a signature or delivery into another deal',async()=>{
 await recordVerified(db,'verified',{...e('signed','contract_sent','shared'),deal_id:'deal-one'},1);
 const first=await projectContact(db,'shared',{dealId:'deal-one'}),second=await projectContact(db,'shared',{dealId:'deal-two'});
 assert.equal(first.website,'contract_sent');assert.equal(second,null);
 await assert.rejects(recordVerified(db,'verified',{...e('signed','contract_sent','shared'),deal_id:'deal-two'},2),/collision/);
});
test('new confirmed decisions reverse earlier flags even when received out of order',async()=>{
 const base={deal_id:'flags',contact_id:'flag-contact'};
 await recordVerified(db,'verified',{...e('later','ai_continue_approved'),...base,occurred_at:'2026-12-03T02:00:00Z'},1);
 await recordVerified(db,'verified',{...e('earlier','ai_declined'),...base,occurred_at:'2026-12-03T01:00:00Z'},2);
 const state=await projectContact(db,'flag-contact',{dealId:'flags'});assert.equal(state.aiDeclined,false);
});
test('a stream excluded by the selected package does not carry into the projection',async()=>{
 const base={deal_id:'package-deal',contact_id:'package-contact'};
 await recordVerified(db,'verified',{...e('package-web','contract_sent'),...base},1);
 await recordVerified(db,'verified',{...e('package-ai','ai_trial_started'),...base},2);
 const web=await projectContact(db,'package-contact',{dealId:'package-deal',packageType:'website',now:1000});
 const ai=await projectContact(db,'package-contact',{dealId:'package-deal',packageType:'ai',now:1000});
 assert.equal(web.website,'contract_sent');assert.equal(web.ai,'none');assert.equal(ai.website,'none');assert.equal(ai.ai,'trial');
});
test('payment projection requires a fresh live snapshot for this exact deal',async()=>{
 await recordVerified(db,'ghl',{...e('old','final_paid','p'),deal_id:'deal'},1);
 assert.equal(await projectContact(db,'p',{dealId:'deal',packageType:'website',now:1000}),null);
 sql.prepare("INSERT INTO payment_snapshots(invoice_id,transaction_id,deal_id,contact_id,package_type,event,amount_cents,live_mode,status,checked_at) VALUES('invp','txp','deal','p','website','final_paid',59025,1,'confirmed',1000)").run();
 assert.equal((await projectContact(db,'p',{dealId:'deal',packageType:'website',now:1001})).websitePaid,false);
 sql.prepare("INSERT INTO payment_snapshots(invoice_id,transaction_id,deal_id,contact_id,package_type,event,amount_cents,live_mode,status,checked_at) VALUES('invp-deposit','txp-deposit','deal','p','website','deposit_paid',19675,1,'confirmed',1000)").run();
 assert.equal((await projectContact(db,'p',{dealId:'deal',packageType:'website',now:1001})).websitePaid,true);
 assert.equal((await projectContact(db,'p',{dealId:'deal',packageType:'website',now:1901})).websitePaid,false);
 assert.equal(await projectContact(db,'p',{dealId:'other',packageType:'website',now:1001}),null);
 sql.prepare("UPDATE payment_snapshots SET status='not_confirmed' WHERE invoice_id='invp'").run();
 const refunded=await projectContact(db,'p',{dealId:'deal',packageType:'website',now:1001});assert.equal(refunded.websitePaid,false);assert.equal(refunded.paymentUnverified,true);
});
test('AI paid status uses a fresh snapshot independently of website',async()=>{
 await recordVerified(db,'ghl',{...e('oldai','ai_subscription_paid','ai-contact'),deal_id:'deal-ai'},1);
 assert.equal(await projectContact(db,'ai-contact',{dealId:'deal-ai',packageType:'webai',now:1000}),null);
 sql.prepare("INSERT INTO subscription_snapshots(subscription_id,provider_subscription_id,transaction_id,deal_id,contact_id,package_type,amount_cents,live_mode,status,checked_at) VALUES('sub','provider','a-tx','deal-ai','ai-contact','webai',44900,1,'confirmed',1000)").run();
 let state=await projectContact(db,'ai-contact',{dealId:'deal-ai',packageType:'webai',now:1001});assert.equal(state.aiPaid,true);assert.equal(state.websitePaid,false);
 sql.prepare("UPDATE subscription_snapshots SET status='not_confirmed' WHERE subscription_id='sub'").run();
 state=await projectContact(db,'ai-contact',{dealId:'deal-ai',packageType:'webai',now:1001});assert.equal(state.aiPaid,false);assert.equal(state.subscriptionUnverified,true);
});
test('signature requires a current document bound to the exact deal',async()=>{
 await recordVerified(db,'verified',{...e('signed-old','contract_signed','doc-contact'),deal_id:'doc-deal'},1);
 assert.equal(await projectContact(db,'doc-contact',{dealId:'doc-deal',packageType:'website',now:1000}),null);
 sql.prepare("INSERT INTO document_snapshots(document_id,document_name,kind,deal_id,contact_id,package_type,live_mode,status,checked_at) VALUES('doc','CSA','csa','doc-deal','doc-contact','website',1,'confirmed',1000)").run();
 let state=await projectContact(db,'doc-contact',{dealId:'doc-deal',packageType:'website',now:1001});assert.equal(state.website,'contract_signed');
 state=await projectContact(db,'doc-contact',{dealId:'doc-deal',packageType:'website',now:1901});assert.equal(state.website,'none');assert.equal(state.documentsUnverified,true);
});
test('an unset or invalid package cannot expose events from either stream',async()=>{
 const base={deal_id:'unset-deal',contact_id:'unset-contact'};
 await recordVerified(db,'verified',{...e('unset-web','contract_sent'),...base},1);
 await recordVerified(db,'verified',{...e('unset-ai','ai_trial_started'),...base},2);
 for(const packageType of ['',null,'other'])assert.equal(await projectContact(db,'unset-contact',{dealId:'unset-deal',packageType,now:1000}),null);
 const both=await projectContact(db,'unset-contact',{dealId:'unset-deal',packageType:'webai',now:1000});
 assert.equal(both.website,'contract_sent');assert.equal(both.ai,'trial');
});
test('changing contact isolates events and every type of proof, including after failure or expiry',async()=>{
 const deal='switch-deal',old='switch-old',next='switch-new';
 await recordVerified(db,'verified',{...e('switch-delivery','site_delivered'),deal_id:deal,contact_id:old},1);
 await recordVerified(db,'verified',{...e('switch-trial','ai_trial_started'),deal_id:deal,contact_id:old},2);
 sql.prepare("INSERT INTO payment_snapshots(invoice_id,transaction_id,deal_id,contact_id,package_type,event,amount_cents,live_mode,status,checked_at) VALUES('switch-inv','switch-tx',?,?,'webai','final_paid',74775,1,'confirmed',1000)").run(deal,old);
 sql.prepare("INSERT INTO payment_snapshots(invoice_id,transaction_id,deal_id,contact_id,package_type,event,amount_cents,live_mode,status,checked_at) VALUES('switch-deposit','switch-deposit-tx',?,?,'webai','deposit_paid',24925,1,'confirmed',1000)").run(deal,old);
 sql.prepare("INSERT INTO subscription_snapshots(subscription_id,provider_subscription_id,transaction_id,deal_id,contact_id,package_type,amount_cents,live_mode,status,checked_at) VALUES('switch-sub','switch-provider','switch-atx',?,?,'webai',44900,1,'confirmed',1000)").run(deal,old);
 sql.prepare("INSERT INTO document_snapshots(document_id,document_name,kind,deal_id,contact_id,package_type,live_mode,status,checked_at) VALUES('switch-doc','CSA','csa',?,?,'webai',1,'confirmed',1000)").run(deal,old);
 const scope={dealId:deal,packageType:'webai',now:1001};
 const before=await projectContact(db,old,scope);assert.equal(before.siteDelivered,true);assert.equal(before.websitePaid,true);assert.equal(before.aiPaid,true);
 assert.equal(await projectContact(db,next,scope),null);
 sql.prepare("UPDATE payment_snapshots SET status='unknown' WHERE invoice_id='switch-inv'").run();
 sql.prepare("UPDATE subscription_snapshots SET status='not_confirmed' WHERE subscription_id='switch-sub'").run();
 const failed=await projectContact(db,old,scope);assert.equal(failed.websitePaid,false);assert.equal(failed.aiPaid,false);assert.equal(failed.paymentUnverified,true);assert.equal(failed.subscriptionUnverified,true);
 const stale=await projectContact(db,old,{...scope,now:1901});assert.equal(stale.websitePaid,false);assert.equal(stale.aiPaid,false);assert.equal(stale.documentsUnverified,true);
 assert.equal(await projectContact(db,next,{...scope,now:1901}),null);
});
test('late delivery revocation and AI decisions are ordered by event time, not arrival',async()=>{
 const base={deal_id:'late-deal',contact_id:'late-contact'};
 const record=(id,event,time)=>recordVerified(db,'verified',{...e(id,event),...base,occurred_at:`2026-12-03T0${time}:00:00Z`},10);
 await record('delivery-revoked','site_delivery_revoked',3);
 await record('ai-accepted','ai_continue_approved',4);
 await record('delivery','site_delivered',2);
 await record('ai-declined','ai_declined',1);
 await record('sent','contract_sent',1);
 const state=await projectContact(db,'late-contact',{dealId:'late-deal',packageType:'webai',now:1000});
 assert.equal(state.siteDelivered,false);assert.equal(state.website,'contract_sent');assert.equal(state.aiDeclined,false);
});
test('conflicting payment observations cannot close an otherwise delivered deal',async()=>{
 const deal='conflict-deal',contact='conflict-contact';
 await recordVerified(db,'verified',{...e('conflict-delivery','site_delivered'),deal_id:deal,contact_id:contact},1);
 const insert=sql.prepare("INSERT INTO payment_snapshots(invoice_id,transaction_id,deal_id,contact_id,package_type,event,amount_cents,live_mode,status,checked_at) VALUES(?,?,?,?,'website','final_paid',59025,1,?,1000)");
 sql.prepare("INSERT INTO payment_snapshots(invoice_id,transaction_id,deal_id,contact_id,package_type,event,amount_cents,live_mode,status,checked_at) VALUES('conflict-deposit','conflict-deposit-tx',?,?,'website','deposit_paid',19675,1,'confirmed',1000)").run(deal,contact);
 insert.run('conflict-inv1','conflict-tx1',deal,contact,'confirmed');
 insert.run('conflict-inv2','conflict-tx2',deal,contact,'unknown');
 const state=await projectContact(db,contact,{dealId:deal,packageType:'website',now:1001});
 assert.equal(state.websitePaid,true);assert.equal(state.paymentUnverified,true);assert.equal(state.confirmedWebsitePayment,false);assert.equal(dealComplete(state,'website'),false);
});
