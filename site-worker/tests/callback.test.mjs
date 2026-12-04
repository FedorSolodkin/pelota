import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callback, CallbackGate, phoneAllowed, networkOf } from '../callback.mjs';

const OPEN = new Date('2026-12-07T18:00:00Z'); // Monday 13:00 New York
function gateEnv() {
  const data = new Map();
  const storage = { async get(k) { return data.get(k); }, async put(k, v) { data.set(k, v); }, async transaction(fn) { return fn(storage); } };
  const gate = new CallbackGate({ storage });
  return { CALLBACK_GATE: { idFromName: () => 'id', get: () => ({ fetch: (u, init) => gate.fetch(new Request(u, init)) }) } };
}
function setup() {
  const calls = [];
  const prior = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    calls.push(String(url));
    if (String(url).endsWith('/contacts/upsert')) return Response.json({ contact: { id: 'c1' } });
    if (String(url).includes('/workflow/')) return Response.json({ succeeded: true });
    return Response.json({});
  };
  const env = { AI_CALLBACK_ENABLED: 'true', HIGHLEVEL_API_TOKEN: 't', HIGHLEVEL_LOCATION_ID: 'loc', ...gateEnv() };
  const send = (body, { ip = '203.0.113.5', headers = {}, now = OPEN } = {}) => callback(new Request('https://peloni.us/api/ai-callback', {
    method: 'POST', body: JSON.stringify(body),
    headers: { origin: 'https://peloni.us', 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0', 'sec-fetch-site': 'same-origin', 'CF-Connecting-IP': ip, ...headers },
  }), env, now);
  return { env, send, calls, restore: () => { globalThis.fetch = prior; } };
}
const ok = (phone = '+12025550123'.replace('555', '456')) => ({ name: 'Test', phone, consent: true });

test('phone rules refuse fictional, toll-free, premium and own numbers', () => {
  assert.equal(phoneAllowed('+12024561234'), true);
  for (const p of ['+12025550123', '+18005551234', '+18885551234', '+19005551234', '+18047194107', '+1202456123']) assert.equal(phoneAllowed(p), false, p);
  assert.equal(networkOf('203.0.113.5'), '203.0.113.0/24');
  assert.equal(networkOf('2001:db8:abcd:1::1'), '2001:db8:abcd::/48');
});

test('a valid same-origin request with consent enrols exactly one call', async () => {
  const t = setup();
  try {
    const r = await t.send(ok('+12024561234'));
    assert.equal(r.status, 200);
    assert.equal(t.calls.filter(u => u.includes('/workflow/')).length, 1);
  } finally { t.restore(); }
});

test('consent, origin, user agent and calling hours are enforced', async () => {
  const t = setup();
  try {
    assert.equal((await t.send({ name: 'T', phone: '+12024561234', consent: false })).status, 400);
    assert.equal((await t.send(ok('+12024561234'), { headers: { 'sec-fetch-site': 'cross-site' } })).status, 403);
    assert.equal((await t.send(ok('+12024561234'), { headers: { 'user-agent': '' } })).status, 403);
    assert.equal((await t.send(ok('+12024561234'), { now: new Date('2026-12-05T18:00:00Z') })).status, 409, 'Saturday');
    assert.equal((await t.send({ ...ok('+12024561234'), website: 'x' })).status, 400, 'honeypot');
    assert.equal((await t.send(ok('+18005551234'))).status, 400);
    assert.equal(t.calls.length, 0);
  } finally { t.restore(); }
});

test('one call per number per 30 days, one per IP per day, three per network, ten per day', async () => {
  const t = setup();
  try {
    assert.equal((await t.send(ok('+12024561234'), { ip: '198.51.100.1' })).status, 200);
    assert.equal((await t.send(ok('+12024561235'), { ip: '198.51.100.1' })).status, 429, 'same IP');
    assert.equal((await t.send(ok('+12024561234'), { ip: '192.0.2.9' })).status, 429, 'same number');
    assert.equal((await t.send(ok('+12024561240'), { ip: '198.51.100.2' })).status, 200);
    assert.equal((await t.send(ok('+12024561241'), { ip: '198.51.100.3' })).status, 200);
    assert.equal((await t.send(ok('+12024561242'), { ip: '198.51.100.4' })).status, 429, 'fourth from the same /24');
    for (let i = 0; i < 7; i++) assert.equal((await t.send(ok('+1202456130' + i), { ip: `10.${i}.0.1` })).status, 200);
    assert.equal((await t.send(ok('+12024561399'), { ip: '10.99.0.1' })).status, 429, 'daily total of 10');
    const day29 = new Date(OPEN.getTime() + 28 * 86400000), day35 = new Date(OPEN.getTime() + 35 * 86400000);
    assert.equal((await t.send(ok('+12024561234'), { ip: '192.0.2.10', now: day29 })).status, 429, 'still within 30 days');
    assert.equal((await t.send(ok('+12024561234'), { ip: '192.0.2.11', now: day35 })).status, 200, 'number allowed again after 30 days');
  } finally { t.restore(); }
});
