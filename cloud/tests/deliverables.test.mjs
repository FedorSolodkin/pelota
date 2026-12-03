import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {deliverablesApi} from '../deliverables.mjs';
test('administrator saves links; operators read them; stale changes and unsafe links are rejected',async()=>{
 const db=new DatabaseSync(':memory:');db.exec('CREATE TABLE clients(id TEXT PRIMARY KEY)');db.exec(readFileSync(new URL('../deliverables.sql',import.meta.url),'utf8'));const id='11111111-1111-4111-8111-111111111111';db.prepare('INSERT INTO clients VALUES(?)').run(id);
 const env={OWNER_EMAIL:'owner@example.invalid',DB:{prepare(q){const stmt=db.prepare(q);return {bind(...v){return {async first(){return stmt.get(...v)||null},async all(){return {results:stmt.all(...v)}},async run(){return {meta:{changes:Number(stmt.run(...v).changes)}}}}}}}}};
 async function call(user,data){let url=new URL('https://crm.example/api/client-deliverables'+(data?'':'?id='+id));return deliverablesApi(new Request(url,{method:data?'POST':'GET'}),env,user,data,url,100)}
 try{const input={id,kind:'demo',url:'https://example.invalid/demo',revision:0};assert.equal((await call('operator@example.invalid',input)).status,403);assert.equal((await call('owner@example.invalid',{...input,url:'javascript:alert(1)'})).status,400);assert.equal((await call('owner@example.invalid',input)).status,200);assert.equal((await call('owner@example.invalid',input)).status,409);const r=await (await call('operator@example.invalid')).json();assert.equal(r.isAdmin,false);assert.equal(r.items[0].url,input.url);assert.equal(r.items[0].revision,1);assert.equal((await call('owner@example.invalid',{...input,url:'https://example.invalid/new',revision:1})).status,200);assert.equal((await call('owner@example.invalid',{...input,revision:1})).status,409)}finally{db.close()}
});
