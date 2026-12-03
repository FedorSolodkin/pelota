// Discovery only: matches are candidates, never proof or an automatic binding.
// Re-fetch the individual invoice and transaction and independently verify
// the product and deal before writing any payment snapshot.
const idOk=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(s);
async function page(env,path,params){
 const u=new URL('https://services.leadconnectorhq.com'+path);
 for(const [k,v] of Object.entries(params))u.searchParams.set(k,String(v));
 const r=await fetch(u,{headers:{Authorization:'Bearer '+env.HIGHLEVEL_API_TOKEN,Version:'v3',Accept:'application/json'},signal:AbortSignal.timeout(10000)});
 if(!r.ok)throw Error('HighLevel discovery unavailable');
 return r.json();
}
export async function discoverInvoiceCandidates(env,contactId,{liveMode,limit=50}={}){
 if(!env.HIGHLEVEL_API_TOKEN||!idOk(env.HIGHLEVEL_LOCATION_ID)||!idOk(contactId)||typeof liveMode!=='boolean'||!Number.isInteger(limit)||limit<1||limit>50)throw Error('invalid discovery scope');
 const scope={altId:env.HIGHLEVEL_LOCATION_ID,altType:'location',contactId,paymentMode:liveMode?'live':'test',limit,offset:0};
 const [invoices,transactions]=await Promise.all([page(env,'/invoices/',scope),page(env,'/payments/transactions',scope)]);
 if(!Array.isArray(invoices.invoices)||!Array.isArray(transactions.data)||!Number.isInteger(invoices.total)||!Number.isInteger(transactions.totalCount))throw Error('incomplete HighLevel discovery response');
 // Do not silently select from a partial list: the caller must narrow or page it.
 if(invoices.total>invoices.invoices.length||transactions.totalCount>transactions.data.length)throw Error('too many records to safely discover');
 const eligibleInvoice=invoices.invoices.filter(x=>idOk(x?._id)&&x.altId===env.HIGHLEVEL_LOCATION_ID&&x.altType==='location'&&x.contactDetails?.id===contactId&&x.liveMode===liveMode);
 const eligibleTx=transactions.data.filter(x=>idOk(x?._id)&&x.altId===env.HIGHLEVEL_LOCATION_ID&&x.altType==='location'&&x.contactId===contactId&&x.liveMode===liveMode&&x.entityType==='invoice'&&idOk(x.entityId));
 return eligibleInvoice.map(i=>({invoiceId:i._id,status:i.status,invoiceNumber:i.invoiceNumber,transactionIds:eligibleTx.filter(t=>t.entityId===i._id).map(t=>t._id)}));
}
