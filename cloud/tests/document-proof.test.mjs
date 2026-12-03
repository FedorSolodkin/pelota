import {test} from 'node:test';
import assert from 'node:assert/strict';
import {confirmedDocument} from '../deal-sync/document-proof.mjs';
test('document signature requires exact bound document and signed contact',()=>{
 const binding={deal_id:'d',document_id:'doc',contact_id:'c',document_name:'CSA',kind:'csa'},doc={_id:'doc',name:'CSA',locationId:'loc',deleted:false,isExpired:false,status:['completed'],links:[{entityName:'contacts',referenceId:'c',recipientId:'recipient',documentId:'doc',recipientCategory:'recipient',deleted:false}],recipients:[{id:'recipient',role:'signer',hasCompleted:true,signedDate:'2026-12-03T00:00:00Z'}]};
 assert.equal(confirmedDocument(doc,binding,{locationId:'loc'}),true);
 assert.equal(confirmedDocument({...doc,links:[{entityName:'contacts',referenceId:'other',recipientId:'recipient'}]},binding,{locationId:'loc'}),false);
 for(const change of [{deleted:true},{deleted:undefined},{documentId:'other'},{recipientCategory:'cc'}])assert.equal(confirmedDocument({...doc,links:[{...doc.links[0],...change}]},binding,{locationId:'loc'}),false);
 for(const c of [{_id:'other'},{locationId:'other'},{deleted:true},{isExpired:true},{status:['sent']},{name:'other'},{recipients:[]},{recipients:[{id:'c',role:'user',hasCompleted:true,signedDate:'2026-12-03T00:00:00Z'}]},{recipients:[{id:'c',role:'signer',hasCompleted:false}]}])assert.equal(confirmedDocument({...doc,...c},binding,{locationId:'loc'}),false);
 assert.equal(confirmedDocument({...doc,status:['accepted']},{...binding,kind:'ai_authorization'},{locationId:'loc'}),true);
 assert.equal(confirmedDocument({...doc,status:['accepted']},binding,{locationId:'loc'}),false);
});
