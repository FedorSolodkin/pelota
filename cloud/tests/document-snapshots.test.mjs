import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {refreshDocumentSnapshot,currentDocumentEvidence} from '../deal-sync/document-snapshots.mjs';
function fixture(){const sql=new DatabaseSync(':memory:');sql.exec(readFileSync(new URL('../deal-sync/document-snapshots.sql',import.meta.url),'utf8'));sql.prepare("INSERT INTO document_snapshots(document_id,document_name,kind,deal_id,contact_id,package_type,live_mode) VALUES('doc','CSA','csa','deal','c','website',0)").run();const db={prepare(q){const stmt=sql.prepare(q);return {bind(...v){return {async first(){return stmt.get(...v)||null},async run(){return {meta:{changes:Number(stmt.run(...v).changes)}}}}}}}};return {sql,env:{DB:db,HIGHLEVEL_API_TOKEN:'test',HIGHLEVEL_LOCATION_ID:'loc'}}}
const doc={_id:'doc',name:'CSA',locationId:'loc',deleted:false,isExpired:false,status:['completed'],links:[{entityName:'contacts',referenceId:'link',recipientId:'c',documentId:'doc',recipientCategory:'recipient',deleted:false}],recipients:[{id:'c',role:'signer',hasCompleted:true,signedDate:'2026-12-03T00:00:00Z'}]};
test('document snapshot clears confirmation if voided, absent or lookup fails',async()=>{
 const {env}=fixture(),original=globalThis.fetch;let current=doc;globalThis.fetch=async()=>Response.json({documents:current?[current]:[]});
 try{assert.equal((await refreshDocumentSnapshot(env,'doc',false,1)).status,'confirmed');current={...doc,deleted:true};assert.equal((await refreshDocumentSnapshot(env,'doc',false,2)).status,'not_confirmed');current=null;assert.equal((await refreshDocumentSnapshot(env,'doc',false,3)).status,'unknown');globalThis.fetch=async()=>{throw Error('offline')};assert.equal((await refreshDocumentSnapshot(env,'doc',false,4)).status,'unknown')}finally{globalThis.fetch=original}
});
test('sent but unsigned is stored separately and cleared on a failed lookup',async()=>{
 const {sql,env}=fixture(),original=globalThis.fetch;globalThis.fetch=async()=>Response.json({documents:[{...doc,status:['sent'],recipients:[{id:'c',role:'signer',hasCompleted:false}]}]});
 try{const result=await refreshDocumentSnapshot(env,'doc',false,10);assert.equal(result.sent,true);assert.equal(result.status,'not_confirmed');assert.equal(sql.prepare('SELECT sent FROM document_snapshots').get().sent,1);globalThis.fetch=async()=>{throw Error('offline')};await refreshDocumentSnapshot(env,'doc',false,11);assert.equal(sql.prepare('SELECT sent FROM document_snapshots').get().sent,0)}finally{globalThis.fetch=original}
});
test('document evidence cannot cross deal, package or freshness',()=>{
 const scope={dealId:'deal',contactId:'c',packageType:'website',now:1000};const row={deal_id:'deal',contact_id:'c',package_type:'website',kind:'csa',live_mode:1,status:'confirmed',checked_at:1000};
 assert.equal(currentDocumentEvidence([row],scope).contractSigned,true);for(const c of [{deal_id:'other'},{contact_id:'other'},{package_type:'webai'},{status:'unknown'},{last_error:'unavailable'},{live_mode:0},{checked_at:0}])assert.equal(currentDocumentEvidence([{...row,...c}],scope).contractSigned,false);
});

test('sent document requires an unambiguous linked recipient and never implies signature',async()=>{
 const {sentDocument,confirmedDocument}=await import('../deal-sync/document-proof.mjs');
 const binding={deal_id:'deal',document_id:'doc',contact_id:'c',document_name:'CSA',kind:'csa'};
 const sent={...doc,status:['sent'],recipients:[{id:'c',role:'signer',hasCompleted:false}]};
 assert.equal(sentDocument(sent,binding,{locationId:'loc'}),true);
 assert.equal(confirmedDocument(sent,binding,{locationId:'loc'}),false);
 for(const change of [{status:['draft']},{deleted:true},{isExpired:true},{links:[]},{links:[...sent.links,...sent.links]}])assert.equal(sentDocument({...sent,...change},binding,{locationId:'loc'}),false);
});
