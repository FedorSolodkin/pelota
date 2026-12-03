import {fetchInvoice,fetchTransaction,fetchBoundDocument} from './ghl-read.mjs';
import {expectedInvoiceAmount} from './invoice-proof.mjs';
const valid=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(s);
// An owner must inspect the original record and attest its purpose for this deal.
// Contact, amount and title alone do not establish that relationship.
export async function bindEvidence(env,{clientId,version,kind,documentId,documentName,invoiceId,transactionId,event,liveMode,attested},now,actor){
 if(typeof actor!=='string'||!actor||!Number.isInteger(now)||!valid(clientId)||!Number.isInteger(version)||typeof liveMode!=='boolean'||attested!==true||!['document','invoice'].includes(kind))throw Error('invalid request');
 const db=env.DB,client=await db.prepare('SELECT id,highlevel_id,package_type,updated_at FROM clients WHERE id=?').bind(clientId).first();
 if(!client||client.updated_at!==version||!valid(client.highlevel_id)||!['website','webai'].includes(client.package_type))throw Error('card changed or unsupported package');
 let sql,args;
 if(kind==='invoice'){
  const amount=expectedInvoiceAmount(client.package_type,event);
  if(!valid(invoiceId)||!valid(transactionId)||!amount)throw Error('invalid invoice binding');
  const [invoice,tx]=await Promise.all([fetchInvoice(env,invoiceId),fetchTransaction(env,transactionId)]);
  if(invoice.contactDetails?.id!==client.highlevel_id||invoice.liveMode!==liveMode||tx.contactId!==client.highlevel_id||tx.liveMode!==liveMode||tx.entityType!=='invoice'||tx.entityId!==invoiceId)throw Error('invoice identity mismatch');
  sql="INSERT INTO payment_snapshots(invoice_id,transaction_id,deal_id,contact_id,package_type,event,amount_cents,live_mode) SELECT ?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM clients WHERE id=? AND highlevel_id=? AND package_type=? AND updated_at=?)";
  args=[invoiceId,transactionId,client.id,client.highlevel_id,client.package_type,event,amount,Number(liveMode)];
 }else{
  // The document list response has no verified test/live discriminator yet.
  // Never allow a test document to become evidence for a live deal.
  if(liveMode)throw Error('document mode cannot be verified');
  if(!valid(documentId)||typeof documentName!=='string'||!documentName.trim()||documentName.length>200)throw Error('invalid document binding');
  const doc=await fetchBoundDocument(env,{document_id:documentId,document_name:documentName});
  if(doc.name!==documentName||doc.locationId!==env.HIGHLEVEL_LOCATION_ID||doc.deleted!==false||!Array.isArray(doc.links)||doc.links.filter(x=>x.entityName==='contacts'&&x.referenceId===client.highlevel_id&&x.documentId===documentId&&x.recipientCategory==='recipient'&&x.deleted===false).length!==1)throw Error('document identity mismatch');
  sql="INSERT INTO document_snapshots(document_id,document_name,kind,deal_id,contact_id,package_type,live_mode) SELECT ?,?,'csa',?,?,?,? WHERE EXISTS(SELECT 1 FROM clients WHERE id=? AND highlevel_id=? AND package_type=? AND updated_at=?)";
  args=[documentId,documentName,client.id,client.highlevel_id,client.package_type,Number(liveMode)];
 }
 const audit=db.prepare("INSERT INTO evidence_binding_audit(id,actor,created_at,deal_id,contact_id,package_type,kind,record_id,related_id,purpose,live_mode) SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE changes()=1").bind(crypto.randomUUID(),actor,now,client.id,client.highlevel_id,client.package_type,kind,kind==='invoice'?invoiceId:documentId,kind==='invoice'?transactionId:null,kind==='invoice'?event:'csa',Number(liveMode));
 const result=await db.batch([db.prepare(sql).bind(...args,client.id,client.highlevel_id,client.package_type,version),audit]);
 if(result[0].meta.changes!==1||result[1].meta.changes!==1)throw Error('card changed');
 return {status:'pending'};
}
