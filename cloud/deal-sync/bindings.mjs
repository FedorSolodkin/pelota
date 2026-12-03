import {fetchInvoice,fetchTransaction,fetchBoundDocument,fetchSubscription} from './ghl-read.mjs';
import {expectedInvoiceAmount} from './invoice-proof.mjs';
import {evidenceLiveMode} from './evidence-mode.mjs';
const valid=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(s);
const documentPackages={csa:['website','webai'],ai_authorization:['webai','ai']};
const subscriptionAmounts={webai:44900,ai:49900};
// An owner must inspect the original record and attest its purpose for this deal.
// Contact, amount and title alone do not establish that relationship.
// The binding only records which HighLevel record belongs to the deal; the
// scheduler independently proves signature/payment later. A binding is pending
// (status 'unknown') until then and is never shown as confirmed by itself.
export async function bindEvidence(env,{clientId,version,kind,documentId,documentName,documentKind='csa',invoiceId,transactionId,subscriptionId,event,liveMode,attested},now,actor){
 if(typeof actor!=='string'||!actor||!Number.isInteger(now)||!valid(clientId)||!Number.isInteger(version)||typeof liveMode!=='boolean'||attested!==true||!['document','invoice','subscription'].includes(kind))throw Error('invalid request');
 // A deployment binds only records of the mode it reconciles; a staging Worker
 // in test mode can never write a live binding and production never writes a
 // test binding that it would silently ignore.
 if(liveMode!==evidenceLiveMode(env))throw Error('binding mode does not match deployment');
 const db=env.DB,client=await db.prepare('SELECT id,highlevel_id,package_type,updated_at FROM clients WHERE id=?').bind(clientId).first();
 if(!client||client.updated_at!==version||!valid(client.highlevel_id)||!['website','webai','ai'].includes(client.package_type))throw Error('card changed or unsupported package');
 const guard=[client.id,client.highlevel_id,client.package_type,version];
 const exists='WHERE EXISTS(SELECT 1 FROM clients WHERE id=? AND highlevel_id=? AND package_type=? AND updated_at=?)';
 let sql,args,recordId,relatedId,purpose;
 if(kind==='invoice'){
  if(!['website','webai'].includes(client.package_type))throw Error('package has no website invoices');
  const amount=expectedInvoiceAmount(client.package_type,event);
  if(!valid(invoiceId)||!valid(transactionId)||!amount)throw Error('invalid invoice binding');
  const [invoice,tx]=await Promise.all([fetchInvoice(env,invoiceId),fetchTransaction(env,transactionId)]);
  if(invoice.contactDetails?.id!==client.highlevel_id||invoice.liveMode!==liveMode||tx.contactId!==client.highlevel_id||tx.liveMode!==liveMode||tx.entityType!=='invoice'||tx.entityId!==invoiceId)throw Error('invoice identity mismatch');
  sql=`INSERT INTO payment_snapshots(invoice_id,transaction_id,deal_id,contact_id,package_type,event,amount_cents,live_mode) SELECT ?,?,?,?,?,?,?,? ${exists}`;
  args=[invoiceId,transactionId,client.id,client.highlevel_id,client.package_type,event,amount,Number(liveMode)];
  recordId=invoiceId;relatedId=transactionId;purpose=event;
 }else if(kind==='subscription'){
  const amount=subscriptionAmounts[client.package_type];
  if(!amount)throw Error('package has no AI subscription');
  if(!valid(subscriptionId)||!valid(transactionId))throw Error('invalid subscription binding');
  const [sub,tx]=await Promise.all([fetchSubscription(env,subscriptionId),fetchTransaction(env,transactionId)]);
  // The provider subscription id links the first paid transaction to this
  // exact subscription; the same contact alone is not enough.
  if(!valid(sub.subscriptionId)||sub.contactId!==client.highlevel_id||sub.liveMode!==liveMode||tx.contactId!==client.highlevel_id||tx.liveMode!==liveMode||tx.subscriptionId!==sub.subscriptionId)throw Error('subscription identity mismatch');
  sql=`INSERT INTO subscription_snapshots(subscription_id,provider_subscription_id,transaction_id,deal_id,contact_id,package_type,amount_cents,live_mode) SELECT ?,?,?,?,?,?,?,? ${exists}`;
  args=[subscriptionId,sub.subscriptionId,transactionId,client.id,client.highlevel_id,client.package_type,amount,Number(liveMode)];
  recordId=subscriptionId;relatedId=transactionId;purpose='ai_subscription';
 }else{
  // The document list response has no verified test/live discriminator yet.
  // Never allow a test document to become evidence for a live deal.
  if(liveMode)throw Error('document mode cannot be verified');
  if(!Object.hasOwn(documentPackages,documentKind)||!documentPackages[documentKind].includes(client.package_type))throw Error('document kind does not match package');
  if(!valid(documentId)||typeof documentName!=='string'||!documentName.trim()||documentName.length>200)throw Error('invalid document binding');
  const doc=await fetchBoundDocument(env,{document_id:documentId,document_name:documentName});
  if(doc.name!==documentName||doc.locationId!==env.HIGHLEVEL_LOCATION_ID||doc.deleted!==false||!Array.isArray(doc.links)||doc.links.filter(x=>x.entityName==='contacts'&&x.referenceId===client.highlevel_id&&x.documentId===documentId&&x.recipientCategory==='recipient'&&x.deleted===false).length!==1)throw Error('document identity mismatch');
  sql=`INSERT INTO document_snapshots(document_id,document_name,kind,deal_id,contact_id,package_type,live_mode) SELECT ?,?,?,?,?,?,? ${exists}`;
  args=[documentId,documentName,documentKind,client.id,client.highlevel_id,client.package_type,Number(liveMode)];
  recordId=documentId;relatedId=null;purpose=documentKind;
 }
 const audit=db.prepare("INSERT INTO evidence_binding_audit(id,actor,created_at,deal_id,contact_id,package_type,kind,record_id,related_id,purpose,live_mode) SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE changes()=1").bind(crypto.randomUUID(),actor,now,client.id,client.highlevel_id,client.package_type,kind,recordId,relatedId,purpose,Number(liveMode));
 const result=await db.batch([db.prepare(sql).bind(...args,...guard),audit]);
 if(result[0].meta.changes!==1||result[1].meta.changes!==1)throw Error('card changed');
 return {status:'pending'};
}
