// A trusted API response and a separately verified document-to-deal binding are
// mandatory; neither a tag nor a matching email is proof of a signature.
export function sentDocument(doc,binding,{locationId}){
 if(!doc||!binding||!locationId||!binding.deal_id||!binding.document_id||!binding.contact_id||!binding.document_name||binding.kind!=='csa')return false;
 if(doc._id!==binding.document_id||doc.name!==binding.document_name||doc.locationId!==locationId||doc.deleted!==false||doc.isExpired!==false)return false;
 const statuses=Array.isArray(doc.status)?doc.status:[doc.status];
 if(!statuses.some(s=>['sent','viewed','completed'].includes(s))||!Array.isArray(doc.links))return false;
 return doc.links.filter(x=>x.entityName==='contacts'&&x.referenceId===binding.contact_id&&x.documentId===binding.document_id&&x.recipientCategory==='recipient'&&x.deleted===false&&typeof x.recipientId==='string').length===1;
}
export function confirmedDocument(doc,binding,{locationId}){
 if(!doc||!binding||!locationId||!binding.deal_id||!binding.document_id||!binding.contact_id||!binding.document_name||!['csa','ai_authorization'].includes(binding.kind))return false;
 if(doc._id!==binding.document_id||doc.name!==binding.document_name||doc.locationId!==locationId||doc.deleted!==false||doc.isExpired!==false)return false;
 const statuses=Array.isArray(doc.status)?doc.status:[doc.status];
 if(binding.kind==='csa'&&!statuses.includes('completed'))return false;
 if(binding.kind==='ai_authorization'&&!statuses.some(s=>s==='completed'||s==='accepted'))return false;
 if(!Array.isArray(doc.recipients)||!Array.isArray(doc.links))return false;
 const links=doc.links.filter(x=>x.entityName==='contacts'&&x.referenceId===binding.contact_id&&x.documentId===binding.document_id&&x.recipientCategory==='recipient'&&x.deleted===false&&typeof x.recipientId==='string');
 if(links.length!==1)return false;
 const signers=doc.recipients.filter(r=>r.id===links[0].recipientId&&r.role==='signer');
 return signers.length===1&&signers[0].hasCompleted===true&&typeof signers[0].signedDate==='string'&&Number.isFinite(Date.parse(signers[0].signedDate));
}
