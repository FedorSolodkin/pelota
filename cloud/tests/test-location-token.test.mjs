import {test} from 'node:test';
import assert from 'node:assert/strict';
import {checkSandboxLocationToken} from '../deal-sync/test-location-token.mjs';

test('location exchange is confined to the configured agency and sandbox', async () => {
 const company={userType:'Company',companyId:'agency',scope:'invoices.readonly oauth.write',access_token:'secret'};
 let calls=0;
 const request=async (url,options)=>{calls++;if(url.includes('/invoices/')){assert.equal(new URL(url).searchParams.get('altId'),'ib6lBdH2wHHOrNYybOEo');return Response.json({invoices:[{altId:'ib6lBdH2wHHOrNYybOEo',altType:'location',status:'draft',invoiceNumber:1}]})}assert.equal(url,'https://services.leadconnectorhq.com/oauth/locationToken');assert.equal(options.body.get('companyId'),'agency');assert.equal(options.body.get('locationId'),'ib6lBdH2wHHOrNYybOEo');return Response.json({locationId:'ib6lBdH2wHHOrNYybOEo',scope:'invoices.readonly oauth.write oauth.readonly',access_token:'secret'});};
 assert.equal(await checkSandboxLocationToken(company,'agency',request),true);
 for(const change of [{companyId:'other'},{scope:'invoices.readonly'},{scope:'invoices.readonly oauth.write contacts.write'},{userType:'Location'}]) assert.equal(await checkSandboxLocationToken({...company,...change},'agency',request),false);
 assert.equal(calls,2);
 for(const change of [{locationId:'production'},{companyId:'other'},{scope:'invoices.readonly contacts.write'},{access_token:''}]) {
  const response={userType:'Location',companyId:'agency',locationId:'ib6lBdH2wHHOrNYybOEo',scope:'invoices.readonly',access_token:'secret',...change};
  assert.equal(await checkSandboxLocationToken(company,'agency',async()=>Response.json(response)),false);
 }
 assert.equal(await checkSandboxLocationToken(company,'agency',async()=>{throw Error('secret')}),false);
 let reason='';
 assert.equal(await checkSandboxLocationToken(company,'agency',async()=>Response.json({locationId:'ib6lBdH2wHHOrNYybOEo',access_token:'secret'}),r=>reason=r),false);
 assert.equal(reason,'location_scope_missing');
 await checkSandboxLocationToken(company,'agency',async()=>Response.json({locationId:'ib6lBdH2wHHOrNYybOEo',scope:'invoices.readonly unexpected.readonly',access_token:'secret'}),r=>reason=r);
 assert.equal(reason,'location_scope_unexpected_unexpected.readonly');
 await checkSandboxLocationToken(company,'agency',async()=>Response.json({locationId:'ib6lBdH2wHHOrNYybOEo',scope:'invoices.readonly <secret>',access_token:'secret'}),r=>reason=r);
 assert.equal(reason,'location_scope_unexpected_unrecognized');
 let attempts=0;
 const delayed=async(url)=>{if(url.includes('/invoices/'))return Response.json({invoices:[{altId:'ib6lBdH2wHHOrNYybOEo',altType:'location',status:'draft',invoiceNumber:1}]});if(++attempts<3)return new Response('',{status:400});return Response.json({locationId:'ib6lBdH2wHHOrNYybOEo',scope:'invoices.readonly oauth.readonly',access_token:'secret'})};
 assert.equal(await checkSandboxLocationToken(company,'agency',delayed,()=>{},async()=>{}),true);
 assert.equal(attempts,3);
});
