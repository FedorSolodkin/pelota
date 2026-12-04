import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
// Runs the exact queue queries from worker.mjs against the real schema.
const src=readFileSync(new URL('../worker.mjs',import.meta.url),'utf8');
const nextSql=src.match(/UPDATE leads SET reserved_by=\?,reserved_until=\? WHERE id=\(SELECT[^"]+RETURNING \*/)[0];
const readySql=src.match(/SELECT count\(\*\) n FROM leads WHERE status IN \('ready','retry'\)[^"]+/)[0];
test('a lead that became a client is never handed out or counted, and its data is kept',()=>{
 const db=new DatabaseSync(':memory:');db.exec(readFileSync(new URL('../schema.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../clients-schema.sql',import.meta.url),'utf8'));
 const ins=db.prepare("INSERT INTO leads(id,name,phone,identity,status,available_at) VALUES(?,?,?,?,'ready',0)");ins.run(1,'Client Co','1','a');ins.run(2,'Cold Co','2','b');
 db.prepare("INSERT INTO clients(id,lead_id,company,created_at,updated_at) VALUES('c1',1,'Client Co',1,1)").run();
 assert.equal(db.prepare(readySql).get(100,100).n,1);
 const lead=db.prepare(nextSql).get('op',1900,'op',100,100,100,'op',100);
 assert.equal(lead.id,2);
 db.prepare('UPDATE leads SET reserved_by=NULL,reserved_until=NULL').run();db.prepare("UPDATE leads SET status='done' WHERE id=2").run();
 assert.equal(db.prepare(nextSql).get('op',1900,'op',100,100,100,'op',100),undefined);
 assert.equal(db.prepare("SELECT status FROM leads WHERE id=1").get().status,'ready');
 db.close();
});
