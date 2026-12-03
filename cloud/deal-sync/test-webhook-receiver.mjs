import {verifyMarketplaceSignature} from './webhook-signature.mjs';

// Test-only observation. This handler never records an event as proof and is
// deliberately not mounted in the production Worker. The sink must be an
// isolated test store; the complete payload is never retained.
export async function receiveTestWebhook(request,{locationId,store,verify=verifyMarketplaceSignature}){
 if(request.method!=='POST')return new Response('Method not allowed',{status:405});
 const declared=request.headers.get('content-length');
 if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>65536))return new Response('Too large',{status:413});
 const reader=request.body?.getReader();if(!reader)return new Response('Bad request',{status:400});
 let chunks=[],size=0;for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>65536){await reader.cancel();return new Response('Too large',{status:413})}chunks.push(value)}
 const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length}
 if(!await verify(bytes,request.headers.get('x-ghl-signature')))return new Response('Unauthorized',{status:401});
 let payload;try{payload=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))}catch{return new Response('Invalid JSON',{status:400})}
 const sandboxInstall=payload?.type==='INSTALL'&&payload.installType==='Location'&&locationId==='ib6lBdH2wHHOrNYybOEo'&&payload.locationId===locationId&&payload.appId==='6b113e85179caf1c4b039d3f';
 const sandboxDraft=payload?.type==='InvoiceCreate'&&payload.status==='draft'&&payload.liveMode===true&&locationId==='ib6lBdH2wHHOrNYybOEo';
 if(!payload||Array.isArray(payload)||typeof payload!=='object'||(!sandboxInstall&&(payload.altType!=='location'||payload.altId!==locationId||(payload.liveMode!==false&&!sandboxDraft))))return new Response('Outside test scope',{status:403});
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
 await store({digest,receivedAt:Date.now(),kind:sandboxInstall?'test_install_observation':'test_invoice_observation'});
 return new Response('Accepted',{status:202,headers:{'cache-control':'no-store'}});
}
