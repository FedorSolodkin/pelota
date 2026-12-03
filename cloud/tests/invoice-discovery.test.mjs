import {test} from 'node:test';
import assert from 'node:assert/strict';
import {discoverInvoiceCandidates} from '../deal-sync/invoice-discovery.mjs';

test('discovery scopes records and matches transaction invoice identifiers, never amounts',async()=>{
 const original=globalThis.fetch,env={HIGHLEVEL_API_TOKEN:'secret',HIGHLEVEL_LOCATION_ID:'loc'};
 const base={altId:'loc',altType:'location',liveMode:false};
 let invoices=[{...base,_id:'invoice',contactDetails:{id:'contact'},invoiceNumber:2,status:'paid'},{...base,_id:'foreign',contactDetails:{id:'other'}}];
 let tx=[{...base,_id:'tx',contactId:'contact',entityType:'invoice',entityId:'invoice'},{...base,_id:'wrong',contactId:'contact',entityType:'order',entityId:'invoice'},{...base,_id:'live',contactId:'contact',liveMode:true,entityType:'invoice',entityId:'invoice'}];
 globalThis.fetch=async (url,opt)=>{const u=new URL(url);assert.equal(opt.headers.Version,'v3');assert.equal(u.searchParams.get('contactId'),'contact');assert.equal(u.searchParams.get('paymentMode'),'test');return Response.json(u.pathname==='/invoices/'?{invoices,total:invoices.length}:{data:tx,totalCount:tx.length})};
 try{assert.deepEqual(await discoverInvoiceCandidates(env,'contact',{liveMode:false}),[{invoiceId:'invoice',status:'paid',invoiceNumber:2,transactionIds:['tx']}]);
 tx=Array.from({length:51},(_,i)=>({...base,_id:'t'+i,contactId:'contact',entityType:'invoice',entityId:'invoice'}));
 globalThis.fetch=async url=>Response.json(new URL(url).pathname==='/invoices/'?{invoices,total:invoices.length}:{data:tx.slice(0,50),totalCount:51});
 await assert.rejects(discoverInvoiceCandidates(env,'contact',{liveMode:false}),/too many/);
 }finally{globalThis.fetch=original}
});
