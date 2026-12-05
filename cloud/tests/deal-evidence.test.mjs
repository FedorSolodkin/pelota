import {test} from 'node:test';
import assert from 'node:assert/strict';
import {evidence} from '../deal-evidence.mjs';
test('website and AI indicators remain independent and never infer trial start',()=>{
 const result=evidence({email:'a@example.com',tags:['peloni-deposit-paid','peloni-ai-consent-signed','peloni-deposit-paid','other']});
 assert.deepEqual(result.website.map(x=>x.tag),['peloni-deposit-paid']);
 assert.deepEqual(result.ai.map(x=>x.tag),['peloni-ai-consent-signed']);
 assert.equal(result.emailPresent,true);assert.equal(result.emailBlocked,false);assert.equal(result.trialTagKnown,true);
});
test('email restrictions include global and channel DND or workflow flag',()=>{
 assert.equal(evidence({dnd:true}).emailBlocked,true);
 assert.equal(evidence({dndSettings:{Email:{status:'permanent'}}}).emailBlocked,true);
 assert.equal(evidence({dndSettings:{Email:{status:'inactive'}},tags:['peloni-email-dnd']}).emailBlocked,true);
 assert.equal(evidence({}).emailPresent,false);
});
test('AI-09 trigger is displayed as a contact tag rather than verified deal evidence',()=>{
 const result=evidence({tags:['peloni-ai-trial-started','peloni-ai-trial-cancelled']});
 assert.deepEqual(result.ai.map(x=>x.tag),['peloni-ai-trial-started','peloni-ai-trial-cancelled']);
 assert.match(result.ai[0].label,/verify it belongs to this deal/);
 assert.equal(result.website.length,0);
});
