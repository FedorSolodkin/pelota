import {test} from 'node:test';
import assert from 'node:assert/strict';
import {lookupContactByEmail} from '../deal-sync/contact-lookup.mjs';
const env={HIGHLEVEL_LOCATION_ID:'sandbox',HIGHLEVEL_API_TOKEN:'secret'};
test('exact lookup confines results and refuses ambiguity',async()=>{
 const run=body=>lookupContactByEmail(env,'person@example.com',{request:async(url,opt)=>{assert.equal(new URL(url).searchParams.get('locationId'),'sandbox');assert.equal(opt.headers.Version,'v3');return Response.json(body)}});
 assert.deepEqual(await run({contacts:[]}),{status:'not_found'});
 assert.equal((await run({contacts:[{id:'one',locationId:'sandbox',email:'person@example.com'}]})).status,'candidate');
 assert.equal((await run({contacts:[{id:'one',locationId:'sandbox'},{id:'two',locationId:'sandbox'}]})).status,'ambiguous');
 assert.equal((await run({contacts:[{id:'one',locationId:'sandbox'}],nextCursor:'more'})).status,'ambiguous');
 await assert.rejects(run({contacts:[{id:'one',locationId:'other'}]}));
 await assert.rejects(run({contacts:null}));
});
