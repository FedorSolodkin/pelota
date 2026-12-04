// peloni.us AI callback endpoint (Cloudflare Pages worker, /api/ai-callback).
// Reconstructed from the deployed bundle (source map) on 2026-12-04 and hardened.
// Replace callback.mjs in the peloni.us Pages project with this file and redeploy.
//
// Abuse protection without SMS (owner decision 2026-12-04):
//  - explicit consent checkbox, honeypot field, same-origin JSON only
//  - weekday calling hours 12:00-17:00 America/New_York
//  - valid US NANP numbers only; fictional 555-01xx, toll-free, premium and our own lines refused
//  - one call per phone number per 30 days
//  - one request per IP per day, three per network (/24 IPv4, /48 IPv6) per day
//  - at most 10 calls per day in total
//  - HighLevel DND (all or Call channel) is respected
// It does NOT prove that the person owns the number; that requires SMS/OTP.
import { highlevel } from './highlevel.mjs';

export const callbackConsent = 'I request a call from Peloni Digital’s AI at the number above, using an automated or artificial voice, about my website inquiry. The call may be recorded. This is optional and is not a condition of purchase.';
const json = (status, data) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
const digest = async value => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))].map(b => b.toString(16).padStart(2, '0')).join('');
export const limits = { total: 10, ip: 1, network: 3, phoneDays: 30 };
const ownLines = ['+18047194107', '+18049132510'];
const nonPersonal = new Set(['800', '833', '844', '855', '866', '877', '888', '900', '976']);

export function callbackHours(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', hourCycle: 'h23' }).formatToParts(date);
  const day = parts.find(p => p.type === 'weekday').value;
  const hour = Number(parts.find(p => p.type === 'hour').value);
  return !['Sat', 'Sun'].includes(day) && hour >= 12 && hour < 17;
}

export function phoneAllowed(phone) {
  if (!/^\+1[2-9]\d{2}[2-9]\d{6}$/.test(phone)) return false;
  if (/^\+1\d{3}55501\d{2}$/.test(phone) || ownLines.includes(phone)) return false;
  return !nonPersonal.has(phone.slice(2, 5));
}

export function networkOf(ip) {
  if (ip.includes(':')) return ip.split(':').slice(0, 3).join(':') + '::/48';
  const parts = ip.split('.');
  return parts.length === 4 ? parts.slice(0, 3).join('.') + '.0/24' : ip;
}

export async function callback(request, env, now = new Date()) {
  if (request.method === 'GET') return json(200, { enabled: env.AI_CALLBACK_ENABLED === 'true', open: callbackHours(now) });
  if (request.method !== 'POST') return json(405, {});
  if (env.AI_CALLBACK_ENABLED !== 'true' || !env.CALLBACK_GATE || !env.HIGHLEVEL_API_TOKEN) return json(503, { error: 'unavailable' });
  if (!callbackHours(now)) return json(409, { error: 'calling_hours' });
  if (request.headers.get('origin') !== new URL(request.url).origin) return json(403, {});
  const site = request.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin') return json(403, {});
  if (!request.headers.get('user-agent')) return json(403, {});
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') return json(415, {});
  let body = ''; let size = 0; const decoder = new TextDecoder();
  try {
    for await (const part of request.body || []) {
      size += part.byteLength;
      if (size > 4096) return json(413, {});
      body += decoder.decode(part, { stream: true });
    }
    const fields = JSON.parse(body + decoder.decode());
    if (fields.website) return json(400, {});
    const name = typeof fields.name === 'string' ? fields.name.trim() : '';
    const phone = typeof fields.phone === 'string' ? fields.phone.replace(/[\s().-]/g, '') : '';
    if (!name || name.length > 120 || !/^\+1[2-9]\d{2}[2-9]\d{6}$/.test(phone) || fields.consent !== true) return json(400, { error: 'invalid' });
    if (!phoneAllowed(phone)) return json(400, { error: 'invalid_phone' });
    const ip = request.headers.get('CF-Connecting-IP');
    if (!ip) return json(503, { error: 'unavailable' });
    const gate = env.CALLBACK_GATE.get(env.CALLBACK_GATE.idFromName('peloni-callback'));
    const claim = await gate.fetch('https://callback.internal/claim', { method: 'POST', body: JSON.stringify({ ip: await digest(ip), network: await digest(networkOf(ip)), phone: await digest(phone), now: now.getTime() }) });
    if (!claim.ok) return json(429, { error: 'rate_limited' });
    const result = await highlevel(env, '/contacts/upsert', 'POST', { locationId: env.HIGHLEVEL_LOCATION_ID, name, phone, source: 'Peloni requested AI callback' });
    const id = result.contact?.id;
    if (!id) throw new Error('No callback contact');
    if (result.contact.dnd || result.contact.dndSettings?.Call?.status === 'active') return json(409, { error: 'do_not_call' });
    await highlevel(env, '/contacts/' + id + '/notes', 'POST', { body: ['AI CALLBACK REQUEST · peloni.us/#talk', 'Consent version: 2026-11-23', 'Requested at: ' + now.toISOString(), callbackConsent, 'One requested call only. No SMS or marketing subscription consent.', 'Phone ownership not verified (no SMS).'].join('\n') });
    const enrollment = await highlevel(env, '/contacts/' + id + '/workflow/e0a064f1-700e-4270-b65d-a25afbe62dad', 'POST', {}, 'v3');
    if (enrollment.succeeded !== true && enrollment.succeded !== true) throw new Error('Workflow not enrolled');
    return json(200, { ok: true });
  } catch {
    console.error('AI callback request failed; not retried automatically');
    return json(502, { error: 'callback_failed' });
  }
}

export class CallbackGate {
  constructor(state) { this.state = state; }
  async fetch(request) {
    const { ip, network, phone, now = Date.now() } = await request.json();
    if (typeof ip !== 'string' || typeof network !== 'string' || typeof phone !== 'string') return json(400, {});
    const day = new Date(now).toISOString().slice(0, 10);
    return this.state.storage.transaction(async storage => {
      const saved = await storage.get('limits');
      const daily = saved?.day === day ? saved : { day, total: 0, ips: {}, networks: {} };
      daily.networks ||= {};
      const phoneKey = 'phone:' + phone;
      const lastCall = await storage.get(phoneKey);
      if (Number.isFinite(lastCall) && now - lastCall < limits.phoneDays * 86400000) return json(429, {});
      if (daily.total >= limits.total || (daily.ips[ip] || 0) >= limits.ip || (daily.networks[network] || 0) >= limits.network) return json(429, {});
      daily.total++;
      daily.ips[ip] = (daily.ips[ip] || 0) + 1;
      daily.networks[network] = (daily.networks[network] || 0) + 1;
      await storage.put('limits', daily);
      await storage.put(phoneKey, now);
      return json(200, {});
    });
  }
}
