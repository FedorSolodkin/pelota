import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {testOAuthStateStore} from '../deal-sync/test-oauth-state.mjs';

test('sandbox states expire, are consumed once, and have bounded capacity',async()=>{
 const sql=new DatabaseSync(':memory:');sql.exec(readFileSync(new URL('../deal-sync/test-oauth-state.sql',import.meta.url),'utf8'));
 const db={prepare(q){const stmt=sql.prepare(q);return {bind(...v){return {async first(){return stmt.get(...v)||null},async run(){return {meta:{changes:Number(stmt.run(...v).changes)}}}}}}}};
 let now=1000;const store=testOAuthStateStore(db,()=>now), hash='a'.repeat(64);
 await store.storeState(hash,2000);assert.equal(await store.claimState(hash),true);assert.equal(await store.claimState(hash),false);
 await store.storeState(hash,2000);now=2000;assert.equal(await store.claimState(hash),false);
 for(let i=0;i<50;i++)await store.storeState(i.toString(16).padStart(64,'0'),3000);
 await assert.rejects(()=>store.storeState('f'.repeat(64),3000));
 now=3000;await store.storeState('f'.repeat(64),4000);assert.equal(await store.claimState('f'.repeat(64)),true);
});
