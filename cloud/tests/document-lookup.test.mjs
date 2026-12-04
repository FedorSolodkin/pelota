import test from 'node:test';
import assert from 'node:assert/strict';
import {fetchBoundDocument} from '../deal-sync/ghl-read.mjs';

test('document lookup respects HighLevel page limit and advances to the next page', async () => {
 const original = globalThis.fetch;
 const skips = [];
 globalThis.fetch = async input => {
  const url = new URL(input);
  assert.equal(url.searchParams.get('limit'), '21');
  skips.push(url.searchParams.get('skip'));
  return Response.json({documents: skips.length === 1
   ? Array.from({length: 21}, (_, i) => ({_id: `other-${i}`}))
   : [{_id: 'target'}]});
 };
 try {
  assert.equal((await fetchBoundDocument({HIGHLEVEL_API_TOKEN:'test', HIGHLEVEL_LOCATION_ID:'loc'}, {document_id:'target',document_name:'Contract'}))._id, 'target');
  assert.deepEqual(skips, ['0','21']);
 } finally { globalThis.fetch = original; }
});
