'use strict';
// voice-session.js with FAKE dependencies. No server, no network, no real key, no AI calls, no real ElevenLabs session.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const V = require('../voice-session.js');
const KEY = 'sk_test_SECRET_KEY_123456';
const TOK = 'g'.repeat(20) + 'H7c9D2e4F6k8L0m1N3p5';
const H = { origin: 'https://michael1986.com', host: 'michael1986.com', 'x-mcp-token': TOK };
function mk(over = {}) {
  const st = { v: null, writes: 0, upstream: 0 };
  const d = {
    headers: H, now: 1000000, day: '2026-12-01', readToken: () => TOK, killed: () => false, readKey: () => KEY,
    readState: () => st.v, writeState: s => { st.v = JSON.parse(JSON.stringify(s)); st.writes++; },
    fetchSigned: async (k, a) => { st.upstream++; st.k = k; st.a = a; return { signedUrl: 'wss://api.elevenlabs.io/v1/convai/conversation?agent_id=' + a + '&conversation_signature=abc' }; },
    ...over,
  };
  return { d, st };
}

test('success: fixed agent id used, signed URL returned, the key never appears in the response', async () => {
  const { d, st } = mk();
  const r = await V.createSession(d);
  assert.strictEqual(r.status, 200); assert.strictEqual(st.a, V.AGENT_ID); assert.strictEqual(st.k, KEY);
  assert.ok(r.body.signedUrl.startsWith('wss://')); assert.strictEqual(r.body.maxSeconds, 600); assert.strictEqual(r.body.remainingToday, 4);
  assert.ok(!JSON.stringify(r).includes(KEY), 'secret must not leak'); assert.ok(!JSON.stringify(r).includes(TOK), 'gateway secret must not leak');
});
test('identity: every route needs the gateway secret; a typed identity header or a wrong/short/missing secret is refused, nothing is called', async () => {
  const bad = [{ origin: H.origin, host: H.host }, { ...H, 'x-mcp-token': TOK.slice(0, -1) }, { ...H, 'x-mcp-token': TOK + 'x' }, { ...H, 'x-mcp-token': '' },
    { ...H, 'x-mcp-token': undefined, 'x-forwarded-email': 'michael@example.com', authorization: 'Bearer ' + TOK }];
  for (const h of bad) {
    const { d, st } = mk({ headers: h });
    for (const f of [V.createSession, V.ping, V.endSession, V.status]) { const r = await f(d); assert.strictEqual(r.status, 401, f.name + ' ' + JSON.stringify(h)); }
    assert.strictEqual(st.upstream, 0); assert.strictEqual(st.writes, 0, 'no state change without identity');
  }
  for (const readToken of [() => '', () => 'short', () => { throw new Error('ENOENT'); }]) { // secret missing/short = fail closed
    const { d } = mk({ readToken }); assert.strictEqual((await V.createSession(d)).status, 401);
  }
});
test('origin: missing, foreign or malformed origin is refused and nothing is called', async () => {
  for (const h of [{ host: H.host, 'x-mcp-token': TOK }, { ...H, origin: 'https://evil.example' }, { ...H, origin: 'not a url' }, { origin: H.origin, 'x-mcp-token': TOK }]) {
    const { d, st } = mk({ headers: h });
    const r = await V.createSession(d); assert.strictEqual(r.status, 403, JSON.stringify(h)); assert.strictEqual(st.upstream, 0);
  }
});
test('kill switch: stopped (or unreadable switch) refuses with 503, no upstream call', async () => {
  for (const killed of [() => true, () => { throw new Error('fs'); }]) {
    const { d, st } = mk({ killed }); const r = await V.createSession(d);
    assert.strictEqual(r.status, 503); assert.strictEqual(r.body.error, 'disabled'); assert.strictEqual(st.upstream, 0);
  }
});
test('missing key: 503 no_key, no upstream call', async () => {
  for (const readKey of [() => '', () => { throw new Error('ENOENT'); }]) {
    const { d, st } = mk({ readKey }); const r = await V.createSession(d);
    assert.strictEqual(r.status, 503); assert.strictEqual(r.body.error, 'no_key'); assert.strictEqual(st.upstream, 0);
  }
});
test('one at a time: a double click / two tabs at once reach upstream only once', async () => {
  const { d, st } = mk();
  const rs = await Promise.all([V.createSession(d), V.createSession(d), V.createSession(d)]);
  assert.deepStrictEqual(rs.map(r => r.status).sort(), [200, 409, 409]); assert.strictEqual(st.upstream, 1);
  assert.strictEqual(st.v.sessions, 1, 'only one session is counted');
});
test('cooldown and daily limit; a new day resets the counter', async () => {
  const s2 = mk(); s2.d.now = 5000000; s2.st.v = { day: s2.d.day, sessions: 2, activeUntil: 0, lastAt: s2.d.now - 1000, lastPing: 0 };
  const c = await V.createSession(s2.d); assert.strictEqual(c.status, 429); assert.strictEqual(c.body.error, 'cooldown'); assert.strictEqual(s2.st.upstream, 0);
  const s3 = mk(); s3.st.v = { day: s3.d.day, sessions: 5, activeUntil: 0, lastAt: 0, lastPing: 0 };
  const l = await V.createSession(s3.d); assert.strictEqual(l.status, 429); assert.strictEqual(l.body.error, 'daily_limit'); assert.strictEqual(s3.st.upstream, 0);
  const s4 = mk(); s4.st.v = { day: '2026-11-30', sessions: 5, activeUntil: 0, lastAt: 0, lastPing: 0 };
  assert.strictEqual((await V.createSession(s4.d)).status, 200);
});
test('abandoned session (network lost / browser closed, no end message): the slot frees by itself after 45 s without a ping', async () => {
  const { d, st } = mk();
  assert.strictEqual((await V.createSession(d)).status, 200);
  d.now += 20000; assert.strictEqual(V.ping(d).body.active, true);              // client alive: ping at +20 s
  d.now += 40000; assert.strictEqual((await V.createSession(d)).body.error, 'busy', 'only 40 s since the last ping: still active');
  d.now += 6000;  assert.strictEqual(V.status(d).body.active, false);           // 46 s of silence = abandoned
  assert.strictEqual((await V.createSession(d)).status, 200, 'new session allowed without any end message'); assert.strictEqual(st.upstream, 2);
});
test('hard stop: even with pings, a session is over after maxSessionMs', async () => {
  const { d } = mk(); await V.createSession(d);
  for (let i = 0; i < 45; i++) { d.now += 14000; V.ping(d); }  // 630 s of pings
  assert.strictEqual(V.status(d).body.active, false); assert.deepStrictEqual(V.ping(d).body, { active: false });
});
test('ping: needs identity and a live session; tells the client to hang up when the session is not active', async () => {
  const { d } = mk();
  assert.deepStrictEqual(V.ping(d).body, { active: false }, 'nothing running');
  await V.createSession(d); d.now += 5000;
  const p = V.ping(d); assert.strictEqual(p.body.active, true); assert.strictEqual(p.body.secondsLeft, 595);
  V.endSession(d); assert.deepStrictEqual(V.ping(d).body, { active: false });
});
test('reservation fails closed: if the state cannot be saved, upstream is never called', async () => {
  const { d, st } = mk({ writeState: () => { throw new Error('disk'); } });
  const r = await V.createSession(d); assert.strictEqual(r.status, 500); assert.strictEqual(st.upstream, 0);
});
test('upstream failure releases the active slot; bad key maps to 503, other errors to 502; no key leak', async () => {
  const a = mk({ fetchSigned: async () => { throw new Error('boom ' + KEY); } });
  let r = await V.createSession(a.d); assert.strictEqual(r.status, 502); assert.ok(!JSON.stringify(r).includes(KEY));
  assert.strictEqual(a.st.v.activeUntil, 0, 'slot released');
  const b = mk({ fetchSigned: async () => ({ status: 401 }) });
  r = await V.createSession(b.d); assert.strictEqual(r.status, 503); assert.strictEqual(r.body.error, 'bad_key');
  const c = mk({ fetchSigned: async () => ({ signedUrl: '' }) });
  assert.strictEqual((await V.createSession(c.d)).status, 502);
});
test('end releases the slot; status reports remaining and the switch', async () => {
  const { d, st } = mk();
  await V.createSession(d); assert.ok(st.v.activeUntil > d.now);
  assert.strictEqual(V.endSession({ ...d, headers: { host: 'x', 'x-mcp-token': TOK } }).status, 403); assert.ok(st.v.activeUntil > d.now);
  assert.strictEqual(V.endSession(d).status, 200); assert.strictEqual(st.v.activeUntil, 0);
  const s = V.status(d); assert.deepStrictEqual(s.body, { enabled: true, remainingToday: 4, active: false, maxSeconds: 600 });
  assert.strictEqual(V.status({ ...d, killed: () => true }).body.enabled, false);
});
test('limits stay within the approved trial: 5 sessions/day, 10 minutes each', () => {
  assert.strictEqual(V.LIMITS.dailySessions, 5); assert.strictEqual(V.LIMITS.maxSessionMs, 600000);
});
test('server.js wiring: voice block present once, new routes only, key never written to a response, feature off unless the switch file exists', () => {
  const p = path.join(__dirname, '..', 'server.js'); if (!fs.existsSync(p)) return;
  const s = fs.readFileSync(p, 'utf8'), count = (x) => s.split(x).length - 1;
  assert.strictEqual(count('// voice v1 route'), 1); assert.strictEqual(count('// voice v1\n'), 1);
  for (const r of ['/api/voice/session', '/api/voice/ping', '/api/voice/end', '/api/voice/status']) assert.strictEqual(count('"' + r + '"'), 1, r);
  assert.ok(s.includes('killed: () => !fs.existsSync(VOICE_ON_FILE)'), 'off by default');
  assert.ok(s.includes('readToken: () => fs.readFileSync(process.env.MAI_API_WRITE_TOKEN_FILE || "/opt/michael-ai/api-write.token", "utf8")'), 'same gateway secret as the other guards');
  const a = s.indexOf('// voice v1 route'), b = s.indexOf('// ---------- Push notification routes', a);
  assert.ok(a > 0 && b > a && b - a < 2000, 'the route block is small and delimited');
  const blk = s.slice(a, b); assert.ok(!/key|token/i.test(blk.replace(/voiceDeps|res\.setHeader/g, '')), 'the route block never touches a key or secret');
});
