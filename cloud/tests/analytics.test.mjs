import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {analyticsApi} from '../analytics.mjs';
import {readFileSync} from 'node:fs';
const dealTables=['deliverables.sql','deal-sync/payment-snapshots.sql','deal-sync/subscription-snapshots.sql','deal-sync/binding-audit.sql'].map(f=>readFileSync(new URL('../'+f,import.meta.url),'utf8')).join('\n');
test('analytics is owner-only and scopes calls and distinct card events to the period',async()=>{
 const sql=new DatabaseSync(':memory:');sql.exec('CREATE TABLE calls(operator TEXT,result TEXT,created_at INTEGER); CREATE TABLE client_events(actor TEXT,client_id TEXT,kind TEXT,body TEXT,created_at INTEGER); CREATE TABLE clients(id TEXT PRIMARY KEY,test_deal INTEGER NOT NULL DEFAULT 0,highlevel_id TEXT NOT NULL DEFAULT \'\',package_type TEXT NOT NULL DEFAULT \'\')');sql.exec(dealTables);
 sql.exec("INSERT INTO calls VALUES ('a','connected',100),('a','no_answer',101),('b','connected',200); INSERT INTO client_events VALUES ('a','c','status','meeting',100),('a','c','status','meeting',101),('b','c','status','meeting',102),('a','d','status','interested',99)");
 const env={OWNER_EMAIL:'owner@example.invalid',DB:{prepare(q){const stmt=sql.prepare(q);return {bind(...args){return {async all(){return {results:stmt.all(...args)}},async first(){return stmt.get(...args)}}}}}}};
 const call=async(user,query)=>{let url=new URL('https://crm.example/api/analytics?'+query);return analyticsApi(new Request(url),env,user,url)};
 try{assert.equal((await call('other@example.invalid','start=100&end=200')).status,403);assert.equal((await call('owner@example.invalid','start=200&end=100')).status,400);let response=await call('owner@example.invalid','start=100&end=200');let result=await response.json();assert.equal(result.totals.calls,2);assert.equal(result.totals.connected,1);assert.equal(result.totals.meetings,1);assert.equal(result.operators.length,2);assert.equal(result.operators[0].meetings,1);assert.equal(result.operators[1].meetings,1);assert.equal(result.payments,0);assert.equal(result.commissions_cents,null)}finally{sql.close()}
});
test('test deals are excluded from sales analytics',async()=>{
 const sql=new DatabaseSync(':memory:');sql.exec("CREATE TABLE calls(operator TEXT,result TEXT,created_at INTEGER); CREATE TABLE client_events(actor TEXT,client_id TEXT,kind TEXT,body TEXT,created_at INTEGER); CREATE TABLE clients(id TEXT PRIMARY KEY,test_deal INTEGER NOT NULL DEFAULT 0,highlevel_id TEXT NOT NULL DEFAULT \'\',package_type TEXT NOT NULL DEFAULT \'\'); INSERT INTO clients(id,test_deal) VALUES ('real',0),('test',1); INSERT INTO client_events VALUES ('a','real','status','interested',100),('a','test','status','interested',100),('a','test','status','meeting',101)");sql.exec(dealTables);
 const env={OWNER_EMAIL:'o@example.invalid',DB:{prepare(q){const stmt=sql.prepare(q);return {bind(...args){return {async all(){return {results:stmt.all(...args)}},async first(){return stmt.get(...args)}}}}}}};
 const url=new URL('https://crm.example/api/analytics?start=100&end=200');
 try{const r=await (await analyticsApi(new Request(url),env,'o@example.invalid',url)).json();assert.equal(r.totals.clients_created,1);assert.equal(r.totals.meetings,0)}finally{sql.close()}
});
