import {test} from 'node:test';
import assert from 'node:assert/strict';
import {verifyMarketplaceSignature} from '../deal-sync/webhook-signature.mjs';
const base64=data=>Buffer.from(data).toString('base64');
test('Ed25519 authenticates exact webhook bytes and rejects forged signatures',async()=>{
 const pair=await crypto.subtle.generateKey({name:'Ed25519'},true,['sign','verify']);
 const publicKey=base64(await crypto.subtle.exportKey('spki',pair.publicKey));
 const payload=new TextEncoder().encode('{"amount":100, "status":"paid"}');
 const sig=base64(await crypto.subtle.sign('Ed25519',pair.privateKey,payload));
 assert.equal(await verifyMarketplaceSignature(payload,sig,publicKey),true);
 assert.equal(await verifyMarketplaceSignature(new TextEncoder().encode('{"amount":100,"status":"paid"}'),sig,publicKey),false);
 assert.equal(await verifyMarketplaceSignature(payload,'N/A',publicKey),false);
 assert.equal(await verifyMarketplaceSignature(payload,sig),false);
 assert.equal(await verifyMarketplaceSignature(new Uint8Array(1048577),sig,publicKey),false);
});
