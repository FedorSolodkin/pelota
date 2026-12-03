// Authenticated, read-only access to a single invoice. IDs are bound internally;
// callers must separately verify its contact, amount, purpose and payment mode.
export async function fetchInvoice(env,invoiceId){
 if(!env.HIGHLEVEL_API_TOKEN||!env.HIGHLEVEL_LOCATION_ID)throw Error('HighLevel read access is not configured');
 if(typeof invoiceId!=='string'||!/^[a-zA-Z0-9_-]{1,100}$/.test(invoiceId))throw Error('invalid invoice ID');
 const url=new URL('https://services.leadconnectorhq.com/invoices/'+encodeURIComponent(invoiceId));
 url.searchParams.set('altId',env.HIGHLEVEL_LOCATION_ID);url.searchParams.set('altType','location');
 const response=await fetch(url,{headers:{Authorization:'Bearer '+env.HIGHLEVEL_API_TOKEN,Version:'2023-02-21',Accept:'application/json'},signal:AbortSignal.timeout(10000)});
 if(!response.ok)throw Error('HighLevel invoice lookup failed');
 const invoice=await response.json();
 if(!invoice||invoice._id!==invoiceId||invoice.altId!==env.HIGHLEVEL_LOCATION_ID||invoice.altType!=='location')throw Error('HighLevel invoice identity mismatch');
 return invoice;
}
export async function fetchTransaction(env,transactionId){
 if(!env.HIGHLEVEL_API_TOKEN||!env.HIGHLEVEL_LOCATION_ID)throw Error('HighLevel read access is not configured');
 if(typeof transactionId!=='string'||!/^[a-zA-Z0-9_-]{1,100}$/.test(transactionId))throw Error('invalid transaction ID');
 const url=new URL('https://services.leadconnectorhq.com/payments/transactions/'+encodeURIComponent(transactionId));
 url.searchParams.set('altId',env.HIGHLEVEL_LOCATION_ID);url.searchParams.set('altType','location');
 const response=await fetch(url,{headers:{Authorization:'Bearer '+env.HIGHLEVEL_API_TOKEN,Version:'2021-04-15',Accept:'application/json'},signal:AbortSignal.timeout(10000)});
 if(!response.ok)throw Error('HighLevel transaction lookup failed');
 const body=await response.json();
 // HighLevel can return a one-element array for an individual transaction.
 // Reject multiple records rather than selecting an arbitrary match.
 const tx=Array.isArray(body)?(body.length===1?body[0]:null):body;
 if(!tx||tx._id!==transactionId||tx.altId!==env.HIGHLEVEL_LOCATION_ID||tx.altType!=='location')throw Error('HighLevel transaction identity mismatch');
 return tx;
}
export async function fetchSubscription(env,subscriptionId){
 if(!env.HIGHLEVEL_API_TOKEN||!env.HIGHLEVEL_LOCATION_ID)throw Error('HighLevel read access is not configured');
 if(typeof subscriptionId!=='string'||!/^[a-zA-Z0-9_-]{1,100}$/.test(subscriptionId))throw Error('invalid subscription ID');
 const url=new URL('https://services.leadconnectorhq.com/payments/subscriptions/'+encodeURIComponent(subscriptionId));
 url.searchParams.set('altId',env.HIGHLEVEL_LOCATION_ID);url.searchParams.set('altType','location');
 const response=await fetch(url,{headers:{Authorization:'Bearer '+env.HIGHLEVEL_API_TOKEN,Version:'2021-04-15',Accept:'application/json'},signal:AbortSignal.timeout(10000)});
 if(!response.ok)throw Error('HighLevel subscription lookup failed');
 const sub=await response.json();if(!sub||sub._id!==subscriptionId||sub.altId!==env.HIGHLEVEL_LOCATION_ID||sub.altType!=='location')throw Error('HighLevel subscription identity mismatch');return sub;
}
// Search only by a previously verified document title, never by client email.
// A missing record or an incomplete result is not proof of an unsigned document.
export async function fetchBoundDocument(env,binding){
 if(!env.HIGHLEVEL_API_TOKEN||!env.HIGHLEVEL_LOCATION_ID)throw Error('HighLevel read access is not configured');
 if(typeof binding?.document_id!=='string'||!/^[a-zA-Z0-9_-]{1,100}$/.test(binding.document_id)||typeof binding.document_name!=='string'||!binding.document_name.trim()||binding.document_name.length>200)throw Error('invalid document binding');
 for(let page=0;page<3;page++){
  const url=new URL('https://services.leadconnectorhq.com/proposals/document');url.searchParams.set('locationId',env.HIGHLEVEL_LOCATION_ID);url.searchParams.set('query',binding.document_name);url.searchParams.set('limit','50');url.searchParams.set('skip',String(page*50));
  const response=await fetch(url,{headers:{Authorization:'Bearer '+env.HIGHLEVEL_API_TOKEN,Version:'v3',Accept:'application/json'},signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw Error('HighLevel document lookup failed');
  const body=await response.json();if(!Array.isArray(body.documents))throw Error('unexpected document response');
  const matches=body.documents.filter(d=>d._id===binding.document_id);if(matches.length>1)throw Error('ambiguous document response');if(matches.length===1)return matches[0];
  if(body.documents.length<50)break;
 }
 throw Error('bound document not found in bounded search');
}
