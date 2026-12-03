import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {refreshSubscriptionSnapshot,currentSubscriptionEvidence} from '../deal-sync/subscription-snapshots.mjs';
function fixture(){const sql=new DatabaseSync(':memory:');sql.exec(readFileSync(new URL('../deal-sync/subscription-snapshots.sql',import.meta.url),'utf8'));sql.prepare("INSERT INTO subscription_snapshots(subscription_id,provider_subscription_id,transaction_id,deal_id,contact_id,package_type,amount_cents,live_mode) VALUES('sub','provider','tx','deal','c','webai',44900,0)").run();const db={prepare(q){const stmt=sql.prepare(q);return {bind(...v){return {async first(){return stmt.get(...v)||null},async run(){return {meta:{changes:Number(stmt.run(...v).changes)}}}}}}}};return {sql,env:{DB:db,HIGHLEVEL_API_TOKEN:'test',HIGHLEVEL_LOCATION_ID:'loc'}}}
test('AI subscription cancels confirmation on cancellation, refund, or lookup failure',async()=>{
 const {env}=fixture(),original=globalThis.fetch,common={altId:'loc',altType:'location',contactId:'c',liveMode:false,currency:'USD'};let sub={...common,_id:'sub',subscriptionId:'provider',status:'active',amount:449},tx={...common,_id:'tx',subscriptionId:'provider',status:'succeeded',amount:449,amountRefunded:0};
 globalThis.fetch=async url=>Response.json(String(url).includes('/subscriptions/')?sub:tx);
 try{assert.equal((await refreshSubscriptionSnapshot(env,'sub',false,1)).status,'confirmed');sub={...sub,status:'canceled'};assert.equal((await refreshSubscriptionSnapshot(env,'sub',false,2)).status,'not_confirmed');sub={...sub,status:'active'};tx={...tx,amountRefunded:1};assert.equal((await refreshSubscriptionSnapshot(env,'sub',false,3)).status,'not_confirmed');globalThis.fetch=async()=>{throw Error('offline')};assert.equal((await refreshSubscriptionSnapshot(env,'sub',false,4)).status,'unknown')}finally{globalThis.fetch=original}
});
test('AI evidence requires matching deal and fresh live data',()=>{
 const scope={dealId:'deal',contactId:'c',packageType:'webai',now:1000};const row={deal_id:'deal',contact_id:'c',package_type:'webai',amount_cents:44900,live_mode:1,status:'confirmed',checked_at:1000};
 assert.equal(currentSubscriptionEvidence([row],scope),true);
 for(const c of [{deal_id:'other'},{amount_cents:49900},{status:'unknown'},{last_error:'unavailable'},{live_mode:0},{checked_at:0}])assert.equal(currentSubscriptionEvidence([{...row,...c}],scope),false);
});
test('AI snapshot rejects a delayed response after a newer cancellation',async()=>{
 const {env,sql}=fixture(),original=globalThis.fetch,common={altId:'loc',altType:'location',contactId:'c',liveMode:false,currency:'USD'};
 const sub={...common,_id:'sub',subscriptionId:'provider',status:'active',amount:449},tx={...common,_id:'tx',subscriptionId:'provider',status:'succeeded',amount:449,amountRefunded:0};let release,slow=true;const gate=new Promise(r=>release=r);
 globalThis.fetch=async url=>{const isSub=String(url).includes('/subscriptions/');if(slow){if(isSub)await gate;return Response.json(isSub?sub:tx)}return Response.json(isSub?{...sub,status:'canceled'}:tx)};
 try{const first=refreshSubscriptionSnapshot(env,'sub',false,1);await new Promise(r=>setTimeout(r,10));slow=false;assert.equal((await refreshSubscriptionSnapshot(env,'sub',false,2)).status,'not_confirmed');release();assert.equal((await first).status,'superseded');assert.equal(sql.prepare('SELECT status FROM subscription_snapshots').get().status,'not_confirmed')}finally{globalThis.fetch=original}
});
