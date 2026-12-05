import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {chatApi} from '../client-chat.mjs';
import {deliverablesApi} from '../deliverables.mjs';

const ADMIN='owner@example.com',ANNA='anna@example.com',BORIS='boris@example.com',CARD='11111111-1111-4111-8111-111111111111',OTHER='22222222-2222-4222-8222-222222222222';
function setup(){
 const db=new DatabaseSync(':memory:');
 for(const f of ['schema.sql','clients-schema.sql','deliverables.sql','client-chat.sql'])db.exec(readFileSync(new URL('../'+f,import.meta.url),'utf8'));
 db.prepare("INSERT INTO clients(id,company,owner,created_at,updated_at) VALUES(?,?,?,1,1),(?,?,NULL,1,1)").run(CARD,'Fictional Roofing',BORIS,OTHER,'Other Co');
 db.prepare("INSERT INTO client_events(id,client_id,actor,kind,body,created_at) VALUES('e1',?,?,'status','interested',1)").run(CARD,ANNA);
 const env={OWNER_EMAIL:ADMIN,DB:{prepare(q){const stmt=db.prepare(q);return {bind(...a){return {async first(){return stmt.get(...a)||null},async all(){return {results:stmt.all(...a)}},async run(){return {meta:{changes:Number(stmt.run(...a).changes)}}},_exec(){return {meta:{changes:Number(stmt.run(...a).changes)}}}}}}},async batch(stmts){db.exec('BEGIN');try{const out=stmts.map(s=>s._exec());db.exec('COMMIT');return out}catch(e){db.exec('ROLLBACK');throw e}}}};
 const call=async(path,user,data,now=100)=>{const url=new URL('https://crm.example'+path);const res=await chatApi(new Request(url,{method:data?'POST':'GET'}),env,user,data,url,now);return {status:res.status,...await res.json()}};
 const inbox=user=>db.prepare('SELECT recipient,kind,actor,body,client_id,read_at FROM notifications WHERE recipient=? ORDER BY created_at,rowid').all(user).map(x=>({...x}));
 return {db,env,call,inbox};
}

test('operator message reaches the administrator and the other operators of the card, never the author',async()=>{
 const {call,inbox,db}=setup();
 const r=await call('/api/client-message',ANNA,{id:CARD,topic:'before_demo',body:'Клиент хочет синие цвета и фото команды'});
 assert.equal(r.status,200);assert.equal(r.notified,2);
 assert.equal(inbox(ANNA).length,0);
 const [admin]=inbox(ADMIN);assert.equal(admin.kind,'message');assert.equal(admin.client_id,CARD);assert.match(admin.body,/anna@example.com · Fictional Roofing · Пожелания перед демо: Клиент хочет синие/);
 assert.equal(inbox(BORIS).length,1); // current holder of the card
 db.close();
});

test('administrator message reaches the card creator, the holder and anyone who wrote in the chat',async()=>{
 const {call,inbox,db}=setup();
 await call('/api/client-message','carol@example.com',{id:CARD,topic:'general',body:'Перезвонить в пятницу'});
 const r=await call('/api/client-message',ADMIN,{id:CARD,topic:'site_feedback',body:'Обновил главную, посмотрите'});
 assert.equal(r.notified,3);
 for(const u of [ANNA,BORIS,'carol@example.com'])assert.match(inbox(u).at(-1).body,/^Администратор · Fictional Roofing · Замечания по сайту: Обновил главную/);
 assert.equal(inbox(ADMIN).length,1); // only Carol's message, not their own
 const thread=await call('/api/client-messages?id='+CARD,ANNA);
 assert.deepEqual(thread.messages.map(m=>[m.author,m.topic,m.fromAdmin]),[['carol@example.com','general',false],[ADMIN,'site_feedback',true]]);
 assert.equal(thread.isAdmin,false);assert.equal(thread.topics.demo_feedback,'Замечания по демо');
 db.close();
});

test('messages are validated and an unknown card is refused',async()=>{
 const {call,db}=setup();
 assert.equal((await call('/api/client-message',ANNA,{id:CARD,topic:'gossip',body:'x'})).status,400);
 assert.equal((await call('/api/client-message',ANNA,{id:CARD,topic:'general',body:'   '})).status,400);
 assert.equal((await call('/api/client-message',ANNA,{id:CARD,topic:'general',body:'x'.repeat(4001)})).status,400);
 assert.equal((await call('/api/client-message',ANNA,{id:'33333333-3333-4333-8333-333333333333',topic:'general',body:'x'})).status,404);
 assert.equal((await call('/api/client-messages?id=bad',ANNA)).status,400);
 assert.equal(db.prepare('SELECT count(*) n FROM client_messages').get().n,0);
 db.close();
});

test('each user sees and marks only their own notifications',async()=>{
 const {call,inbox,db}=setup();
 await call('/api/client-message',ANNA,{id:CARD,topic:'general',body:'Первое'},100);
 await call('/api/client-message',ANNA,{id:CARD,topic:'general',body:'Второе'},101);
 let r=await call('/api/notifications',ADMIN);assert.equal(r.unread,2);assert.equal(r.items[0].company,'Fictional Roofing');assert.match(r.items[0].body,/Второе/);
 assert.equal((await call('/api/notifications',ANNA)).items.length,0);
 // Boris cannot mark the administrator's notification read.
 assert.equal((await call('/api/notifications-read',BORIS,{id:r.items[0].id})).updated,0);
 assert.equal((await call('/api/notifications-read',ADMIN,{id:r.items[0].id},200)).updated,1);
 assert.equal((await call('/api/notifications',ADMIN)).unread,1);
 assert.equal((await call('/api/notifications-read',ADMIN,{client_id:CARD},201)).updated,1);
 assert.equal((await call('/api/notifications',ADMIN)).unread,0);
 assert.equal((await call('/api/notifications-read',BORIS,{all:true},202)).updated,2);
 assert.equal((await call('/api/notifications-read',BORIS,{})).status,400);
 assert.ok(inbox(BORIS).every(n=>n.read_at===202));
 db.close();
});

test('a new or updated demo or site link notifies the operators of the card, not the administrator',async()=>{
 const {env,inbox,db}=setup();
 const save=async(data,now)=>{const url=new URL('https://crm.example/api/client-deliverables');return (await deliverablesApi(new Request(url,{method:'POST'}),env,ADMIN,data,url,now)).status};
 assert.equal(await save({id:CARD,kind:'demo',url:'https://demo.example/1',revision:0},100),200);
 assert.equal(await save({id:CARD,kind:'demo',url:'https://demo.example/2',revision:1},101),200);
 assert.equal(await save({id:CARD,kind:'site',url:'https://site.example',revision:0},102),200);
 assert.deepEqual(inbox(ANNA).map(n=>[n.kind,n.body]),[['demo_updated','Добавлено демо · Fictional Roofing'],['demo_updated','Обновлено демо · Fictional Roofing'],['site_updated','Добавлен сайт · Fictional Roofing']]);
 assert.equal(inbox(BORIS).length,3);assert.equal(inbox(ADMIN).length,0);
 // A rejected (stale) save sends nothing.
 assert.equal(await save({id:CARD,kind:'demo',url:'https://demo.example/3',revision:1},103),409);
 assert.equal(inbox(ANNA).length,3);
 db.close();
});
