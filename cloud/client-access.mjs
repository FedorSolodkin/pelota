export const isAdmin = (env,user) => user === String(env.OWNER_EMAIL || '').trim().toLowerCase();
export const scoped = (env,user) => env.OPERATOR_CLIENT_ISOLATION === 'true' && !isAdmin(env,user);

// Run before dispatch so chat, evidence, and deliverables share the same access boundary.
export async function canAccessClientRoute(req,env,user,url,data) {
 if (!scoped(env,user) || !url.pathname.startsWith('/api/client')) return true;
 const path=url.pathname;
 if (['/api/client-highlevel-search','/api/client-highlevel-lookup'].includes(path)) return false;
 const id=req.method==='GET'?url.searchParams.get('id'):data?.id??data?.clientId;
 if (!id) return true;
 const row=await env.DB.prepare('SELECT id FROM clients WHERE id=? AND assigned_operator=? AND test_deal=0').bind(id,user).first();
 return Boolean(row);
}
