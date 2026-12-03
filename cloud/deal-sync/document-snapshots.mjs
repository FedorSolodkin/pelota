import {fetchBoundDocument} from './ghl-read.mjs';
import {confirmedDocument,sentDocument} from './document-proof.mjs';
export async function refreshDocumentSnapshot(env,id,liveMode,now){
 if(typeof liveMode!=='boolean'||!Number.isInteger(now)||typeof id!=='string'||!/^[a-zA-Z0-9_-]{1,100}$/.test(id))throw Error('invalid refresh input');
 const db=env.DB,row=await db.prepare("UPDATE document_snapshots SET revision=revision+1,status='unknown',sent=0,checked_at=NULL WHERE document_id=? AND live_mode=? AND (last_error IS NULL OR last_error<>'binding_changed') RETURNING *").bind(id,Number(liveMode)).first();
 if(!row)throw Error('binding not found');
 let status='unknown',sent=0;try{const doc=await fetchBoundDocument(env,row),scope={locationId:env.HIGHLEVEL_LOCATION_ID};sent=Number(sentDocument(doc,row,scope));status=confirmedDocument(doc,row,scope)?'confirmed':'not_confirmed'}catch{}
 const result=await db.prepare('UPDATE document_snapshots SET status=?,sent=?,checked_at=? WHERE document_id=? AND live_mode=? AND revision=?').bind(status,sent,now,id,Number(liveMode),row.revision).run();
 return {status:result.meta.changes?status:'superseded',sent:Boolean(result.meta.changes&&sent)};
}
const fresh=(r,now,maxAge)=>r.last_error==null&&Number.isInteger(r.checked_at)&&r.checked_at<=now&&now-r.checked_at<=maxAge;
export function currentDocumentEvidence(rows,{dealId,contactId,packageType,now,maxAge=900,liveMode=true}){
 if(!dealId||!contactId||!['website','webai','ai'].includes(packageType)||!Number.isInteger(now)||!Number.isInteger(maxAge)||maxAge<=0||typeof liveMode!=='boolean')throw Error('invalid evidence scope');
 const mode=Number(liveMode),scoped=rows.filter(r=>r.deal_id===dealId&&r.contact_id===contactId&&r.package_type===packageType&&r.live_mode===mode&&fresh(r,now,maxAge));
 const valid=scoped.filter(r=>r.status==='confirmed');
 const sent=scoped.some(r=>r.kind==='csa'&&(r.sent===1||r.status==='confirmed'));
 return {contractSent:packageType!=='ai'&&sent,contractSigned:packageType!=='ai'&&valid.some(r=>r.kind==='csa'),aiConsentSigned:packageType!=='website'&&valid.some(r=>r.kind==='ai_authorization')};
}
// A fresh, error-free snapshot of a document that is still sent/viewed but not
// yet signed is the normal waiting state, not a discrepancy. Everything else
// that is not a fresh confirmation (unknown, stale, failed lookup, deleted,
// expired, voided or re-linked document) requires review and blocks any
// signature confirmation for the deal.
export function documentNeedsReview(row,{now,maxAge=900}){
 if(!fresh(row,now,maxAge))return true;
 if(row.status==='confirmed')return false;
 return !(row.status==='not_confirmed'&&row.sent===1);
}
