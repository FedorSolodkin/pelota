import {fetchInvoice,fetchTransaction,fetchBoundDocument,fetchSubscription} from './ghl-read.mjs';
import {bindingAmount} from './invoice-proof.mjs';
import {dealLiveMode} from './evidence-mode.mjs';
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
 const db=env.DB,client=await db.prepare('SELECT id,highlevel_id,package_type,updated_at,test_deal FROM clients WHERE id=?').bind(clientId).first();
 // A production test deal binds only test-mode records; every other card only live.
 if(!client||liveMode!==dealLiveMode(env,client))throw Error('binding mode does not match deal');
 if(client.updated_at!==version||!valid(client.highlevel_id)||!['website','webai','ai'].includes(client.package_type))throw Error('card changed or unsupported package');
 const guard=[client.id,client.highlevel_id,client.package_type,version];
 const exists='WHERE EXISTS(SELECT 1 FROM clients WHERE id=? AND highlevel_id=? AND package_type=? AND updated_at=?)';
 let sql,args,recordId,relatedId,purpose;
 if(kind==='invoice'){
  // Website invoices for website/webai; the monthly AI invoice for webai/ai.
  if(event==='ai_paid'?!['webai','ai'].includes(client.package_type):!['website','webai'].includes(client.package_type))throw Error(event==='ai_paid'?'package has no AI invoices':'package has no website invoices');
  const amount=bindingAmount(client.package_type,event);
  if(!valid(invoiceId)||!valid(transactionId)||!amount)throw Error('invalid invoice binding');
  const [invoice,tx]=await Promise.all([fetchInvoice(env,invoiceId),fetchTransaction(env,transactionId)]);
  if(invoice.contactDetails?.id!==client.highlevel_id||invoice.liveMode!==liveMode||tx.contactId!==client.highlevel_id||tx.liveMode!==liveMode||tx.entityType!=='invoice'||tx.entityId!==invoiceId)throw Error('invoice identity mismatch');
  sql=`INSERT INTO payment_snapshots(invoice_id,transaction_id,deal_id,contact_id,package_type,event,amount_cents,live_mode) SELECT ?,?,?,?,?,?,?,? ${exists} ON CONFLICT(invoice_id,live_mode) DO UPDATE SET transaction_id=excluded.transaction_id,contact_id=excluded.contact_id,package_type=excluded.package_type,event=excluded.event,amount_cents=excluded.amount_cents,revision=revision+1,status='unknown',checked_at=NULL,next_check_at=0,lock_until=0,last_attempt=NULL,last_error=NULL WHERE payment_snapshots.deal_id=excluded.deal_id AND payment_snapshots.last_error='binding_changed'`;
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
  sql=`INSERT INTO subscription_snapshots(subscription_id,provider_subscription_id,transaction_id,deal_id,contact_id,package_type,amount_cents,live_mode) SELECT ?,?,?,?,?,?,?,? ${exists} ON CONFLICT(subscription_id,live_mode) DO UPDATE SET provider_subscription_id=excluded.provider_subscription_id,transaction_id=excluded.transaction_id,contact_id=excluded.contact_id,package_type=excluded.package_type,amount_cents=excluded.amount_cents,revision=revision+1,status='unknown',checked_at=NULL,next_check_at=0,lock_until=0,last_attempt=NULL,last_error=NULL WHERE subscription_snapshots.deal_id=excluded.deal_id AND subscription_snapshots.last_error='binding_changed'`;
  args=[subscriptionId,sub.subscriptionId,transactionId,client.id,client.highlevel_id,client.package_type,amount,Number(liveMode)];
  recordId=subscriptionId;relatedId=transactionId;purpose='ai_subscription';
 }else{
  // The document list response has no verified test/live discriminator yet.
  // Never allow a test document to become evidence for a live deal.
  if(liveMode)throw Error('document mode cannot be verified');
  if(!Object.hasOwn(documentPackages,documentKind)||!documentPackages[documentKind].includes(client.package_type))throw Error('document kind does not match package');
  if(!valid(documentId)||typeof documentName!=='string'||!documentName.trim()||documentName.length>200)throw Error('invalid document binding');
  const doc=await fetchBoundDocument(env,{document_id:documentId,document_name:documentName});
  if(doc.name!==documentName||doc.locationId!==env.HIGHLEVEL_LOCATION_ID||doc.deleted!==false||!Array.isArray(doc.links)||doc.links.filter(x=>x.entityName==='contacts'&&x.recipientId===client.highlevel_id&&x.documentId===documentId&&x.recipientCategory==='recipient'&&x.deleted===false).length!==1)throw Error('document identity mismatch');
  sql=`INSERT INTO document_snapshots(document_id,document_name,kind,deal_id,contact_id,package_type,live_mode) SELECT ?,?,?,?,?,?,? ${exists} ON CONFLICT(document_id,live_mode) DO UPDATE SET document_name=excluded.document_name,kind=excluded.kind,contact_id=excluded.contact_id,package_type=excluded.package_type,revision=revision+1,status='unknown',checked_at=NULL,next_check_at=0,lock_until=0,last_attempt=NULL,last_error=NULL,sent=0 WHERE document_snapshots.deal_id=excluded.deal_id AND document_snapshots.last_error='binding_changed'`;
  args=[documentId,documentName,documentKind,client.id,client.highlevel_id,client.package_type,Number(liveMode)];
  recordId=documentId;relatedId=null;purpose=documentKind;
 }
 // A record reset by a contact or package change (last_error='binding_changed')
 // can be bound again to the same deal; any other existing binding still fails.
 const audit=db.prepare("INSERT INTO evidence_binding_audit(id,actor,created_at,deal_id,contact_id,package_type,kind,record_id,related_id,purpose,live_mode) SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE changes()=1").bind(crypto.randomUUID(),actor,now,client.id,client.highlevel_id,client.package_type,kind,recordId,relatedId,purpose,Number(liveMode));
 const result=await db.batch([db.prepare(sql).bind(...args,...guard),audit]);
 if(result[0].meta.changes!==1||result[1].meta.changes!==1)throw Error('card changed');
 return {status:'pending'};
}
