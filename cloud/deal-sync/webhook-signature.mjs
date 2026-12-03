// Marketplace webhook authentication only. Workflow HTTP actions may use a
// different mechanism; a valid signature does not establish invoice identity.
const GHL_PUBLIC_KEY='MCowBQYDK2VwAyEAi2HR1srL4o18O8BRa7gVJY7G7bupbN3H9AwJrHCDiOg=';
function decodeBase64(value){
 if(typeof value!=='string'||! /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value))throw Error('invalid base64');
 return Uint8Array.from(atob(value),c=>c.charCodeAt(0));
}
export async function verifyMarketplaceSignature(rawBody,signature,publicKey=GHL_PUBLIC_KEY){
 if(!(rawBody instanceof Uint8Array)||rawBody.byteLength>1048576||typeof signature!=='string'||signature.length>100)return false;
 try{const sig=decodeBase64(signature);if(sig.length!==64)return false;const key=await crypto.subtle.importKey('spki',decodeBase64(publicKey),{name:'Ed25519'},false,['verify']);return await crypto.subtle.verify('Ed25519',key,sig,rawBody)}catch{return false}
}
