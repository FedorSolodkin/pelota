import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fetchInvoice,fetchTransaction} from '../deal-sync/ghl-read.mjs';

test('individual transaction accepts a single matching array item and rejects ambiguous results',async()=>{
 const original=globalThis.fetch,env={HIGHLEVEL_API_TOKEN:'test',HIGHLEVEL_LOCATION_ID:'loc'},tx={_id:'tx',altId:'loc',altType:'location'};
 try{
  globalThis.fetch=async()=>Response.json([tx]);assert.deepEqual(await fetchTransaction(env,'tx'),tx);
  globalThis.fetch=async()=>Response.json([tx,tx]);await assert.rejects(fetchTransaction(env,'tx'));
  globalThis.fetch=async()=>Response.json([{...tx,_id:'other'}]);await assert.rejects(fetchTransaction(env,'tx'));
 }finally{globalThis.fetch=original}
});
test('invoice lookup is scoped to the configured location and validates identity',async()=>{
 const env={HIGHLEVEL_API_TOKEN:'secret',HIGHLEVEL_LOCATION_ID:'loc'},original=globalThis.fetch;let count=0;
 globalThis.fetch=async(url,options)=>{count++;assert.equal(url.origin,'https://services.leadconnectorhq.com');assert.equal(url.searchParams.get('altId'),'loc');assert.equal(options.headers.Version,'2023-02-21');return Response.json({_id:'inv',altId:'loc',altType:'location'})};
 try{assert.equal((await fetchInvoice(env,'inv'))._id,'inv');await assert.rejects(fetchInvoice(env,'../evil'));assert.equal(count,1);globalThis.fetch=async()=>Response.json({_id:'inv',altId:'other',altType:'location'});await assert.rejects(fetchInvoice(env,'inv'),/identity/);globalThis.fetch=async()=>new Response('',{status:403});await assert.rejects(fetchInvoice(env,'inv'),/lookup/)}finally{globalThis.fetch=original}
});
