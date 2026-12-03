import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {syncLinkedContacts} from '../deal-sync/contact-sync.mjs';

function fixture(){
 const sql=new DatabaseSync(':memory:');
 sql.exec("CREATE TABLE clients(id TEXT PRIMARY KEY,highlevel_id TEXT NOT NULL); INSERT INTO clients VALUES('deal','contact');");
 sql.exec(readFileSync(new URL('../deal-sync/contact-sync.sql',import.meta.url),'utf8'));
 const db={prepare(q){const stmt=sql.prepare(q);return {bind(...v){return {async first(){return stmt.get(...v)||null},async run(){return {meta:{changes:Number(stmt.run(...v).changes)}}}}},async run(){return {meta:{changes:Number(stmt.run().changes)}}}}}};
 return {sql,env:{DB:db,HIGHLEVEL_API_TOKEN:'secret',HIGHLEVEL_LOCATION_ID:'location'}};
}
const contact=(id='contact',locationId='location',tags=['peloni-csa-sent'])=>Response.json({contact:{id,locationId,tags}});
test('only linked contact observations are stored and failures clear stale data',async()=>{
 const {sql,env}=fixture();
 assert.deepEqual(await syncLinkedContacts(env,100,{request:async()=>contact()}),{checked:1,errors:0});
 let row=sql.prepare('SELECT * FROM contact_sync_snapshots').get();
 assert.equal(row.state,'ready');assert.deepEqual(JSON.parse(row.tags_json),['peloni-csa-sent']);assert.equal(row.next_check_at,1000);
 assert.equal((await syncLinkedContacts(env,101,{request:async()=>{throw Error('should not run')}})).checked,0);
 assert.deepEqual(await syncLinkedContacts(env,1000,{request:async()=>contact('other')}),{checked:1,errors:1});
 row=sql.prepare('SELECT * FROM contact_sync_snapshots').get();assert.equal(row.state,'unavailable');assert.equal(row.checked_at,null);assert.equal(row.tags_json,'[]');
 assert.deepEqual(await syncLinkedContacts(env,1300,{request:async()=>contact('contact','other')}),{checked:1,errors:1});
});
test('relink during a delayed lookup cannot apply the old observation',async()=>{
 const {sql,env}=fixture();let release,started;const waiting=new Promise(r=>release=r), entered=new Promise(r=>started=r);
 const first=syncLinkedContacts(env,100,{request:async()=>{started();await waiting;return contact()}});
 await entered;sql.prepare("UPDATE clients SET highlevel_id='newcontact' WHERE id='deal'").run();
 assert.equal((await syncLinkedContacts(env,101,{request:async()=>contact('newcontact','location',['new'])})).checked,1);
 release();await first;
 const row=sql.prepare('SELECT * FROM contact_sync_snapshots').get();assert.equal(row.contact_id,'newcontact');assert.equal(row.state,'ready');assert.deepEqual(JSON.parse(row.tags_json),['new']);
});
test('scoped sandbox run never schedules another client',async()=>{
 const {sql,env}=fixture(),id='c0dec0de-0000-4000-8000-000000000003';
 sql.prepare('INSERT INTO clients VALUES(?,?)').run(id,'sandbox');
 const seen=[];await syncLinkedContacts(env,100,{clientId:id,request:async url=>{seen.push(String(url));return contact('sandbox')}});
 assert.deepEqual(seen,['https://services.leadconnectorhq.com/contacts/sandbox']);
 assert.deepEqual(sql.prepare('SELECT client_id FROM contact_sync_snapshots').all().map(row=>row.client_id),[id]);
});
