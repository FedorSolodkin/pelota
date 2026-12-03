import {verifyMarketplaceSignature} from './webhook-signature.mjs';

// Never trusts an event as payment evidence. Only wakes previously bound invoices.
// This module is not mounted in the production Worker until end-to-end testing.
export async function receiveInvoiceWebhook(request,env,{verify=verifyMarketplaceSignature,now=()=>Math.floor(Date.now()/1000)}={}) {
 const headers={'cache-control':'no-store','x-content-type-options':'nosniff'};
 if(request.method!=='POST')return new Response('Method not allowed',{status:405,headers});
 const size=request.headers.get('content-length');
 if(size!==null&&(!/^\d+$/.test(size)||Number(size)>65536))return new Response('Too large',{status:413,headers});
 const reader=request.body?.getReader();if(!reader)return new Response('Bad request',{status:400,headers});
 let chunks=[],length=0;for(;;){const {done,value}=await reader.read();if(done)break;length+=value.length;if(length>65536){await reader.cancel();return new Response('Too large',{status:413,headers})}chunks.push(value)}
 const bytes=new Uint8Array(length);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length}
 if(!await verify(bytes,request.headers.get('x-ghl-signature')))return new Response('Unauthorized',{status:401,headers});
 let p;try{p=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))}catch{return new Response('Bad request',{status:400,headers})}
 const safeId=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(x);
 if(!p||Array.isArray(p)||typeof p!=='object'||!env.HIGHLEVEL_LOCATION_ID||!env.HIGHLEVEL_APP_ID||p.appId!==env.HIGHLEVEL_APP_ID||p.locationId!==env.HIGHLEVEL_LOCATION_ID||p.altId!==env.HIGHLEVEL_LOCATION_ID||p.altType!=='location'||p.liveMode!==true||!['InvoicePaid','InvoicePartiallyPaid','InvoiceVoid','InvoiceUpdate','InvoiceDelete'].includes(p.type)||!safeId(p._id)||!safeId(p.webhookId))return new Response('Outside scope',{status:403,headers});
 try{
  await env.DB.prepare('INSERT OR IGNORE INTO invoice_webhook_notifications(webhook_id,invoice_id,received_at) VALUES(?,?,?)').bind(p.webhookId,p._id,now()).run();
  const saved=await env.DB.prepare('SELECT invoice_id FROM invoice_webhook_notifications WHERE webhook_id=?').bind(p.webhookId).first();
  if(!saved||saved.invoice_id!==p._id)return new Response('Notification conflict',{status:409,headers});
  return new Response('Accepted',{status:202,headers});
 }
 catch{return new Response('Temporary failure',{status:503,headers})}
}
