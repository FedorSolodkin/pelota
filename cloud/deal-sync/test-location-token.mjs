// Isolated connectivity check. Never expose or persist either token.
const SANDBOX = 'ib6lBdH2wHHOrNYybOEo';
export async function checkSandboxLocationToken(company, expectedCompanyId, request = fetch, diagnostic = () => {}, pause = ms => new Promise(resolve => setTimeout(resolve,ms)), onValidated = async()=>true) {
 const scopes = typeof company?.scope === 'string' ? company.scope.trim().split(/\s+/) : [];
 if (!expectedCompanyId || company?.companyId !== expectedCompanyId || company.userType !== 'Company' ||
     typeof company.access_token !== 'string' || !company.access_token ||
     scopes.length !== 2 || new Set(scopes).size !== 2 || !scopes.includes('invoices.readonly') || !scopes.includes('oauth.write')) {
  diagnostic(company?.companyId !== expectedCompanyId ? 'company' : !scopes.includes('oauth.write') ? 'agency_scope' : 'agency_response'); return false;
 }
 try {
  let response;
  for (let attempt=0;attempt<3;attempt++) {
   response = await request('https://services.leadconnectorhq.com/oauth/locationToken', {
    method:'POST', headers:{Version:'2021-07-28','Content-Type':'application/x-www-form-urlencoded',Accept:'application/json',Authorization:`Bearer ${company.access_token}`},
    body:new URLSearchParams({companyId:expectedCompanyId,locationId:SANDBOX}), signal:AbortSignal.timeout(10000)
   });
   if (response.status!==400 || attempt===2) break;
   await pause(1500);
  }
  if (!response.ok) { diagnostic('exchange_http_' + response.status); return false; }
  const data = await response.json();
  const returnedScopes = typeof data.scope === 'string' ? data.scope.trim().split(/\s+/) : [];
  const failures=[];
  // The documented location-token response does not require userType or companyId.
  if (data.userType != null && data.userType !== 'Location') failures.push('type');
  if (data.locationId !== SANDBOX) failures.push('location');
  if (data.companyId != null && data.companyId !== expectedCompanyId) failures.push('company');
  if (typeof data.access_token !== 'string' || !data.access_token) failures.push('token');
  if (typeof data.scope !== 'string' || !data.scope.trim()) failures.push('scope_missing');
  else {
   if (!returnedScopes.includes('invoices.readonly')) failures.push('invoice_scope_missing');
   const unexpected=returnedScopes.filter(s => !['invoices.readonly','oauth.write','oauth.readonly'].includes(s));
   if (unexpected.length) failures.push('scope_unexpected_' + (unexpected.length <= 8 && unexpected.every(s=>/^[a-z][a-z0-9/_-]{0,40}\.(?:readonly|write)$/.test(s)) ? unexpected.join('+') : 'unrecognized'));
   if (new Set(returnedScopes).size !== returnedScopes.length) failures.push('scope_duplicate');
  }
  if (failures.length) { diagnostic('location_' + failures.join('_')); return false; }
  const url = new URL('https://services.leadconnectorhq.com/invoices/');
  for (const [k,v] of Object.entries({altId:SANDBOX,altType:'location',limit:'10',offset:'0',status:'draft'})) url.searchParams.set(k,v);
  const invoices = await request(url.toString(),{headers:{Version:'2023-02-21',Accept:'application/json',Authorization:`Bearer ${data.access_token}`},signal:AbortSignal.timeout(10000)});
  if (!invoices.ok) { diagnostic('invoice_http_' + invoices.status); return false; }
  const result=await invoices.json();
  if (!Array.isArray(result.invoices)) { diagnostic('invoice_response'); return false; }
  if (!result.invoices.some(i=>i.altId===SANDBOX && i.altType==='location' && i.status==='draft' && (i.invoiceNumber===1 || i.invoiceNumber==='1' || i.invoiceNumber==='000001' || i.invoiceNumber==='INV-000001'))) { diagnostic('invoice_not_found'); return false; }
  if (!await onValidated(data)) { diagnostic('vault_unavailable'); return false; }
  return true;
 } catch { diagnostic('exchange_unavailable'); return false; }
}
