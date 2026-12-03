import {test} from 'node:test';
import assert from 'node:assert/strict';
import {applyEvent,dealComplete} from '../deal-sync/model.mjs';
const event=(id,event)=>({event_id:id,event,occurred_at:'2026-12-02T12:00:00Z'});
test('website and AI advance independently, duplicate and late events never regress',()=>{
 let s=applyEvent(null,event('a','deposit_paid')).state;
 s=applyEvent(s,event('b','ai_trial_started')).state;
 s=applyEvent(s,event('c','contract_sent')).state;
 assert.equal(s.website,'in_development');assert.equal(s.ai,'trial');
 let duplicate=applyEvent(s,event('a','deposit_paid'));assert.equal(duplicate.duplicate,true);assert.deepEqual(duplicate.state,s);
 s=applyEvent(s,event('d','ai_consent_signed')).state;assert.equal(s.website,'in_development');assert.equal(s.ai,'consent_signed');
});
test('completion requires actual paid and delivered evidence for each bought stream',()=>{
 let s=applyEvent(null,event('1','final_paid')).state;assert.equal(dealComplete(s,'website'),false);
 s=applyEvent(s,event('2','site_delivered')).state;assert.equal(dealComplete(s,'website'),true);assert.equal(dealComplete(s,'webai'),false);
 s=applyEvent(s,event('3','ai_subscription_paid')).state;assert.equal(dealComplete(s,'webai'),true);
 s=applyEvent(s,event('4','subscription_cancelled')).state;assert.equal(dealComplete(s,'webai'),false);
});
test('completion fails closed when another payment binding needs review',()=>{
 let s=applyEvent(null,event('paid','final_paid')).state;
 s=applyEvent(s,event('delivered','site_delivered')).state;
 s=applyEvent(s,event('subscription','ai_subscription_paid')).state;
 assert.equal(dealComplete(s,'webai'),true);
 s.paymentUnverified=true;
 assert.equal(dealComplete(s,'website'),false);assert.equal(dealComplete(s,'webai'),false);assert.equal(dealComplete(s,'ai'),true);
 s.paymentUnverified=false;s.subscriptionUnverified=true;
 assert.equal(dealComplete(s,'website'),true);assert.equal(dealComplete(s,'webai'),false);assert.equal(dealComplete(s,'ai'),false);
});
test('malformed event input is rejected',()=>{
 for(const value of [null,{},event('','deposit_paid'),event('x','unsupported'),{...event('x','final_paid'),occurred_at:'bad'}])assert.throws(()=>applyEvent(null,value));
});
import {previewAction} from '../deal-sync/actions.mjs';
test('decision previews require matching contact, package, email and clear DND',()=>{
 const client={highlevel_id:'id',package_type:'webai'}, contact={id:'id',firstName:'Test',lastName:'User',email:'x@example.com',tags:[],dnd:false};
 const p=previewAction(client,contact,'webai_agreed');assert.equal(p.tag,'peloni-deal-webai-agreed');assert.equal(p.requiresConfirmation,true);
 assert.throws(()=>previewAction(client,{...contact,id:'other'},'webai_agreed'));
 assert.throws(()=>previewAction({...client,package_type:'website'},contact,'webai_agreed'));
 assert.throws(()=>previewAction(client,{...contact,email:''},'webai_agreed'));
 assert.throws(()=>previewAction(client,{...contact,dnd:true},'webai_agreed'));
 assert.throws(()=>previewAction(client,{...contact,firstName:''},'webai_agreed'));
 assert.throws(()=>previewAction(client,{...contact,tags:['peloni-email-dnd']},'webai_agreed'));
 assert.throws(()=>previewAction(client,{...contact,tags:['peloni-deal-website-agreed']},'webai_agreed'));
 assert.throws(()=>previewAction(client,{...contact,dndSettings:{Email:{status:'permanent'}}},'webai_agreed'));
 assert.throws(()=>previewAction(client,{...contact,dndSettings:{Email:{status:'unknown'}}},'webai_agreed'));
 assert.throws(()=>previewAction(client,{...contact,dndSettings:{Email:{}}},'webai_agreed'));
 assert.throws(()=>previewAction(client,{...contact,dndSettings:{Email:null}},'webai_agreed'));
 assert.throws(()=>previewAction(client,{...contact,dndSettings:'unexpected'},'webai_agreed'));
 assert.throws(()=>previewAction(client,{...contact,dnd:'false'},'webai_agreed'));
 assert.throws(()=>previewAction(client,{...contact,dnd:undefined},'webai_agreed'));
 assert.throws(()=>previewAction(client,{...contact,tags:null},'webai_agreed'));
 assert.throws(()=>previewAction(client,{...contact,tags:['safe',null]},'webai_agreed'));
 assert.throws(()=>previewAction(client,{...contact,tags:['  PELONI-EMAIL-DND  ']},'webai_agreed'));
 assert.throws(()=>previewAction(client,{...contact,tags:['peloni-ai-continue-no']},'ai_continue'));
 assert.equal(previewAction(client,{...contact,tags:['peloni-deal-webai-agreed']},'webai_agreed').alreadyPresent,true);
});
