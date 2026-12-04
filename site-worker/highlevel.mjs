// Unchanged from the deployed peloni.us bundle; included so the tests run.
export async function highlevel(env, path, method = 'GET', payload, version = '2021-07-28') {
  if (!env.HIGHLEVEL_API_TOKEN || !env.HIGHLEVEL_LOCATION_ID) throw new Error('HighLevel is not configured');
  const response = await fetch('https://services.leadconnectorhq.com' + path, {
    method,
    headers: { Authorization: 'Bearer ' + env.HIGHLEVEL_API_TOKEN, Version: version, 'Content-Type': 'application/json' },
    ...(payload && { body: JSON.stringify(payload) }),
    signal: AbortSignal.timeout(12000),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    console.error('HighLevel request rejected: %s %s (%d)', method, path.split('?')[0], response.status);
    throw new Error('HighLevel request failed');
  }
  return result;
}
