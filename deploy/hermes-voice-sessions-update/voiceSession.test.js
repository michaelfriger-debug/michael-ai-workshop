'use strict';
// voice-session.js v3.1 with FAKE dependencies. No server, no network, no real key, no AI calls, no real ElevenLabs session.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const V = require('../voice-session.js');
const KEY = 'sk_test_SECRET_KEY_123456';
const TOK = 'g'.repeat(20) + 'H7c9D2e4F6k8L0m1N3p5';
const H = { origin: 'https://michael1986.com', host: 'michael1986.com', 'x-mcp-token': TOK };
const T0 = 1000000000000, MIN = 60000;
function mk(cfg, over = {}) {
  const st = { v: null, writes: 0, upstream: 0, logs: [] };
  const d = {
    headers: H, now: T0, day: '2026-12-01', readToken: () => TOK, killed: () => false, readKey: () => KEY,
    readLimits: () => cfg, readState: () => st.v, writeState: s => { st.v = JSON.parse(JSON.stringify(s)); st.writes++; },
    log: e => st.logs.push(e),
    fetchSigned: async (k, a) => { st.upstream++; return { signedUrl: 'wss://api.elevenlabs.io/v1/convai/conversation?agent_id=' + a + '&conversation_signature=abc' }; },
    fetchToken: async () => { st.tokens = (st.tokens || 0) + 1; return { token: 'lk_token_abc' }; },
    ...over,
  };
  return { d, st };
}
const LONG = { sessionSeconds: 1800, allowExtend: true, agentMaxSeconds: 3600 };
const adv = (d, ms) => { d.now += ms; };
async function talk(d, minutes) { for (let i = 0; i < minutes * 4; i++) { adv(d, 15000); const r = V.ping(d); if (!r.body.active) return r; } }

test('first experiment: no config file (or garbage) = 3 minutes, no extension', async () => {
  for (const cfg of [null, undefined, 'x', {}, { sessionSeconds: 'abc' }, { sessionSeconds: NaN }]) {
    const { d } = mk(cfg); const r = await V.createSession(d);
    assert.strictEqual(r.status, 200); assert.strictEqual(r.body.maxSeconds, 180); assert.strictEqual(r.body.canExtend, false);
  }
  const { d } = mk(() => { throw new Error('x'); }, { readLimits: () => { throw new Error('ENOENT'); } });
  assert.strictEqual((await V.createSession(d)).body.maxSeconds, 180);
});
test('normal call 30 min when configured; config cannot raise the 30 min ceiling', async () => {
  assert.strictEqual((await V.createSession(mk(LONG).d)).body.maxSeconds, 1800);
  assert.strictEqual((await V.createSession(mk({ ...LONG, sessionSeconds: 99999 }).d)).body.maxSeconds, 1800);
});
test('the server never promises more than the ElevenLabs agent allows (agent max_duration is 10 min until raised)', async () => {
  const r = await V.createSession(mk({ sessionSeconds: 1800, allowExtend: true }).d);
  assert.strictEqual(r.body.maxSeconds, 600); assert.strictEqual(r.body.canExtend, false, 'no room above the agent limit');
});
test('success: key and gateway secret never appear in the response or the log; fixed agent', async () => {
  const { d, st } = mk(LONG); const r = await V.createSession(d);
  assert.ok(r.body.signedUrl.startsWith('wss://')); assert.strictEqual(r.body.warnAfterSeconds, 1500);
  const all = JSON.stringify([r, st.logs, st.v]); assert.ok(!all.includes(KEY) && !all.includes(TOK));
});
test('identity and origin on every route incl. extend', async () => {
  const bad = [{ origin: H.origin, host: H.host }, { ...H, 'x-mcp-token': TOK + 'x' }, { ...H, 'x-mcp-token': undefined, 'x-forwarded-email': 'a@b.c' }];
  for (const h of bad) { const { d, st } = mk(LONG, { headers: h });
    for (const f of [V.createSession, V.ping, V.endSession, V.status, (x) => V.extend(x, { confirm: true })]) assert.strictEqual((await f(d)).status, 401);
    assert.strictEqual(st.upstream, 0); assert.strictEqual(st.writes, 0); }
  const { d } = mk(LONG, { headers: { ...H, origin: 'https://evil.example' } });
  assert.strictEqual(V.extend(d, { confirm: true }).status, 403); assert.strictEqual(V.ping(d).status, 403);
});
test('switch file off = 503 for sessions; unreadable switch = off', async () => {
  assert.strictEqual((await V.createSession(mk(LONG, { killed: () => true }).d)).body.error, 'disabled');
  assert.strictEqual((await V.createSession(mk(LONG, { killed: () => { throw new Error('x'); } }).d)).status, 503);
});
test('extension: needs allowExtend, explicit confirm:true, an active session, once only; goes to 60 min', async () => {
  const off = mk({ ...LONG, allowExtend: false }); await V.createSession(off.d);
  assert.strictEqual(V.extend(off.d, { confirm: true }).body.error, 'extend_disabled');
  const { d } = mk(LONG);
  assert.strictEqual(V.extend(d, { confirm: true }).body.error, 'no_session');
  await V.createSession(d);
  for (const b of [undefined, null, {}, { confirm: 'true' }, { confirm: 1 }, { confirm: false }]) assert.strictEqual(V.extend(d, b).status, 400, JSON.stringify(b));
  adv(d, 26 * MIN - 0); // keep alive in between
  for (let i = 0; i < 26 * 4; i++) { V.ping({ ...d, now: T0 + i * 15000 }); }
  d.now = T0 + 26 * MIN; assert.strictEqual(V.ping(d).body.active, true);
  const r = V.extend(d, { confirm: true }); assert.strictEqual(r.status, 200); assert.strictEqual(r.body.maxSeconds, 3600);
  assert.strictEqual(V.extend(d, { confirm: true }).body.error, 'already_extended');
  assert.strictEqual(V.ping(d).body.secondsLeft, 3600 - 26 * 60);
});
test('extension is limited by the agent max and by the remaining budget', async () => {
  const a = mk({ sessionSeconds: 600, allowExtend: true, agentMaxSeconds: 900 }); await V.createSession(a.d);
  assert.strictEqual(V.extend(a.d, { confirm: true }).body.maxSeconds, 900);
  const b = mk(LONG); b.st.v = { day: '2026-12-01', month: '2026-12', sessions: 0, secToday: 85 * 60 };
  await V.createSession(b.d);
  assert.strictEqual(b.st.v.activeUntil - b.st.v.startAt, 5 * 60000, 'the call itself is already cut to the 5 minutes left');
  assert.strictEqual(V.extend(b.d, { confirm: true }).body.error, 'no_budget', 'extension cannot create budget that does not exist');
});
test('hard stop at the deadline even if the client keeps pinging', async () => {
  const { d } = mk({ sessionSeconds: 180 }); await V.createSession(d);
  const r = await talk(d, 4); assert.strictEqual(r.body.active, false);
});
test('daily budget 90 min enforced on the server; abandoned and ended sessions both count', async () => {
  const { d, st } = mk(LONG); d.day = '2026-12-01';
  await V.createSession(d); await talk(d, 20); V.endSession(d);
  assert.ok(Math.abs(st.v.secToday - 20 * 60) < 20, 'about 20 min counted');
  for (let i = 0; i < 3; i++) { adv(d, 20000); const r = await V.createSession(d); assert.strictEqual(r.status, 200, 'session ' + i); await talk(d, 25); V.endSession(d); }
  // 20 + 75 = 95 > 90: the third was cut at the budget
  assert.ok(st.v.secToday <= 90 * 60 + 5);
  adv(d, 20000); const r = await V.createSession(d); assert.ok([429].includes(r.status)); assert.ok(['daily_minutes', 'daily_limit'].includes(r.body.error));
  const s = V.status(d).body; assert.ok(s.usage.todayMin >= 89); assert.ok(s.alerts.includes('day_95'));
});
test('the length of a new session is cut to what is left of the day', async () => {
  const { d } = mk(LONG); d.readState = () => ({ day: '2026-12-01', month: '2026-12', sessions: 1, secToday: 80 * 60, secMonth: 80 * 60, lastAt: 0 });
  assert.strictEqual((await V.createSession(d)).body.maxSeconds, 10 * 60);
});
test('monthly budget 200 min: a new month resets it, a new day does not', async () => {
  const { d } = mk(LONG); const base = { sessions: 0, secToday: 0, lastAt: 0 };
  d.readState = () => ({ ...base, day: '2026-12-01', month: '2026-12', secMonth: 199.9 * 60 });
  d.day = '2026-12-02'; assert.strictEqual((await V.createSession(d)).body.error, 'monthly_minutes');
  d.day = '2027-01-01'; assert.strictEqual((await V.createSession(d)).status, 200);
});
test('config can only lower the approved budgets, never raise them', async () => {
  const { d } = mk({ ...LONG, dailyMinutes: 9999, monthlyMinutes: 9999 }); d.readState = () => ({ day: '2026-12-01', month: '2026-12', sessions: 1, secToday: 89.9 * 60 });
  assert.strictEqual((await V.createSession(d)).body.error, 'daily_minutes');
  const low = mk({ ...LONG, dailyMinutes: 5 }).d; low.readState = () => null; assert.strictEqual((await V.createSession(low)).body.maxSeconds, 300);
});
test('abandoned session (no end message, no pings) frees the slot after 45 s and its time is counted', async () => {
  const { d, st } = mk(LONG); await V.createSession(d); await talk(d, 3);
  const before = st.v.secToday; adv(d, 20000); assert.strictEqual((await V.createSession(d)).body.error, 'busy');
  adv(d, 30000); const r = await V.createSession(d); assert.strictEqual(r.status, 200, 'slot is free again');
  assert.ok(st.v.secToday >= before && st.v.secToday < before + 60 + 5, 'counted up to last ping + grace');
  assert.ok(st.logs.some(e => e.ev === 'session_end' && e.how === 'abandoned'));
});
test('double click and 3 parallel starts reach upstream once', async () => {
  const { d, st } = mk(LONG); const rs = await Promise.all([V.createSession(d), V.createSession(d), V.createSession(d)]);
  assert.strictEqual(st.upstream, 1); assert.deepStrictEqual(rs.map(r => r.status).sort(), [200, 409, 409]);
});
test('upstream failure frees the slot and does not consume the daily session', async () => {
  for (const [res, status, err] of [[{ status: 401 }, 503, 'bad_key'], [{ status: 500 }, 502, 'upstream'], [null, 502, 'upstream']]) {
    const { d, st } = mk(LONG, { fetchSigned: async () => res, fetchToken: async () => res }); const r = await V.createSession(d);
    assert.strictEqual(r.status, status); assert.strictEqual(r.body.error, err); assert.strictEqual(st.v.activeUntil, 0); assert.strictEqual(st.v.sessions, 0);
  }
});
test('usage metering: status shows minutes and an ESTIMATED cost; early warning logged once at 80 %', async () => {
  const { d, st } = mk(LONG); await V.createSession(d); await talk(d, 30);
  const u = V.status(d).body.usage; assert.ok(u.monthMin >= 29.5 && u.monthMin <= 30.5); assert.strictEqual(u.costIsEstimate, true); assert.strictEqual(u.estOverageUsdMonth, 0);
  assert.ok(u.estLlmUsdMonth > 0);
  const { d: e, st: es } = mk(LONG); es.v = { day: '2026-12-01', month: '2026-12', sessions: 0, secToday: 73 * 60, secMonth: 100 * 60, lastAt: 0 };
  await V.createSession(e); V.ping(e); V.ping(e);
  assert.strictEqual(es.logs.filter(x => x.ev === 'budget_alert').length, 1, 'one alert per level');
  assert.ok(V.status(e).body.alerts.includes('day_80'));
});
test('end releases the slot and logs the session; status reports the switch', async () => {
  const { d, st } = mk(LONG); await V.createSession(d); await talk(d, 2); assert.strictEqual(V.endSession(d).status, 200);
  assert.strictEqual(st.v.activeUntil, 0); assert.ok(st.logs.some(e => e.ev === 'session_end' && e.how === 'client_end'));
  assert.strictEqual(V.status({ ...d, killed: () => true }).body.enabled, false);
});
test('approved ceilings are fixed in code', () => {
  const L = V.LIMITS; assert.deepStrictEqual([L.dailySessions, L.maxBaseSessionSec, L.extendedMaxSec, L.warnAfterSec, L.dailySeconds, L.monthlySeconds, L.trialSessionSec], [5, 1800, 3600, 1500, 5400, 12000, 180]);
  assert.ok(L.monthlySeconds / 60 < L.includedMonthlyMin);
});
test('real timestamps (epoch ms, beyond 32 bits) survive a state round trip - the v1 Date.now() bug', async () => {
  const { d, st } = mk(LONG); d.now = Date.now(); await V.createSession(d);
  assert.ok(st.v.activeUntil > 2 ** 32 && st.v.startAt > 2 ** 32, 'stored as full numbers');
  assert.strictEqual(V.status(d).body.active, true); adv(d, 15000); assert.strictEqual(V.ping(d).body.active, true);
  assert.strictEqual((await V.createSession(d)).body.error, 'busy');
});
test('v3: one session returns BOTH a WebRTC token and a WebSocket signed URL; secrets never leak', async () => {
  const { d, st } = mk(LONG); const r = await V.createSession(d);
  assert.strictEqual(r.status, 200); assert.strictEqual(r.body.conversationToken, 'lk_token_abc'); assert.ok(r.body.signedUrl.startsWith('wss://'));
  assert.strictEqual(st.upstream, 1); assert.strictEqual(st.tokens, 1);
  assert.ok(st.logs.some(e => e.ev === 'session_start' && e.webrtc === true && e.websocket === true));
  assert.ok(!JSON.stringify([r, st.logs, st.v]).includes(KEY));
});
test('v3: either credential alone is enough (fallback inside one session); a missing fetchToken = websocket only', async () => {
  const a = mk(LONG, { fetchToken: async () => ({ status: 500 }) }); const ra = await V.createSession(a.d);
  assert.strictEqual(ra.status, 200); assert.strictEqual(ra.body.conversationToken, undefined); assert.ok(ra.body.signedUrl);
  const b = mk(LONG, { fetchSigned: async () => { throw new Error('net'); } }); const rb = await V.createSession(b.d);
  assert.strictEqual(rb.status, 200); assert.strictEqual(rb.body.signedUrl, undefined); assert.strictEqual(rb.body.conversationToken, 'lk_token_abc');
  const c = mk(LONG, { fetchToken: undefined }); const rc = await V.createSession(c.d); assert.strictEqual(rc.status, 200); assert.ok(rc.body.signedUrl);
  assert.strictEqual(b.st.v.sessions, 1, 'one daily session either way');
});
test('v3: double click still reaches upstream once for each credential', async () => {
  const { d, st } = mk(LONG); await Promise.all([V.createSession(d), V.createSession(d), V.createSession(d)]);
  assert.strictEqual(st.upstream, 1); assert.strictEqual(st.tokens, 1);
});
test('v3: a key without Agents permission (403 on both) = bad_key, slot freed, no session used', async () => {
  const { d, st } = mk(LONG, { fetchSigned: async () => ({ status: 401 }), fetchToken: async () => ({ status: 403 }) });
  const r = await V.createSession(d); assert.strictEqual(r.body.error, 'bad_key'); assert.strictEqual(st.v.sessions, 0); assert.strictEqual(st.v.activeUntil, 0);
});
test('v3: WebRTC-only mode (switch file) never requests or returns a signed URL; no token = error, slot freed', async () => {
  const { d, st } = mk(LONG, { webrtcOnly: () => true }); const r = await V.createSession(d);
  assert.strictEqual(r.status, 200); assert.strictEqual(r.body.signedUrl, undefined); assert.strictEqual(r.body.conversationToken, 'lk_token_abc');
  assert.strictEqual(st.upstream || 0, 0, 'signed URL never requested'); assert.ok(st.logs.some(e => e.ev === 'session_start' && e.webrtcOnly === true));
  const b = mk(LONG, { webrtcOnly: () => true, fetchToken: async () => ({ status: 500 }) }); const rb = await V.createSession(b.d);
  assert.strictEqual(rb.status, 502); assert.strictEqual(b.st.v.sessions, 0); assert.strictEqual(b.st.upstream || 0, 0);
  const c = mk(LONG, { webrtcOnly: () => { throw new Error('fs'); } }); assert.ok((await V.createSession(c.d)).body.signedUrl, 'unreadable switch = normal mode');
});
test('server.js wiring (when present): v3 constants + v2 routes once, all 5 routes, limits file read, off unless switch file, no key in the route block', () => {
  const p = path.join(__dirname, '..', 'server.js'); if (!fs.existsSync(p)) return;
  const s = fs.readFileSync(p, 'utf8'), count = (x) => s.split(x).length - 1;
  assert.strictEqual(count('// voice v2 route'), 1); assert.strictEqual(count('// voice v3\n'), 1); assert.strictEqual(count('// voice v1'), 0, 'old block replaced'); assert.ok(s.includes('/v1/convai/conversation/token?agent_id='), 'token fetch wired'); assert.ok(s.includes('webrtcOnly: () => fs.existsSync(path.join(DATA_DIR, "voice-webrtc-only"))'), 'webrtc-only switch wired');
  for (const r of ['/api/voice/session', '/api/voice/ping', '/api/voice/end', '/api/voice/status', '/api/voice/extend']) assert.strictEqual(count('"' + r + '"'), 1, r);
  assert.ok(s.includes('killed: () => !fs.existsSync(VOICE_ON_FILE)')); assert.ok(s.includes('voice-limits.json'));
  const a = s.indexOf('// voice v2 route'), b = s.indexOf('// ---------- Push notification routes', a);
  assert.ok(a > 0 && b > a && b - a < 2500); assert.ok(!/key|token/i.test(s.slice(a, b).replace(/voiceDeps|res\.setHeader/g, '')));
});

// ---- v3.1: configurable daily session cap (default 5, hard ceiling 30) ----
async function sessionsUntilRefused(cfg, maxTry) {
  const { d } = mk(cfg); let ok = 0, last = null;
  for (let i = 0; i < maxTry; i++) {
    adv(d, 20000); const r = await V.createSession(d);
    if (r.status !== 200) { last = r; break; }
    ok++; V.endSession(d); // free the single active slot, as a finished call does
  }
  return { ok, last, d };
}
test('v3.1: default daily cap is still 5 when the config has no valid dailySessions', async () => {
  for (const cfg of [null, {}, { dailySessions: 'abc' }, { dailySessions: NaN }, { dailySessions: null }, { dailySessions: undefined }]) {
    const { ok, last } = await sessionsUntilRefused(cfg, 40);
    assert.strictEqual(ok, 5, JSON.stringify(cfg)); assert.strictEqual(last.body.error, 'daily_limit');
  }
});
test('v3.1: dailySessions 30 allows exactly 30 sessions, the 31st is refused with daily_limit', async () => {
  const { ok, last } = await sessionsUntilRefused({ dailySessions: 30, dailyMinutes: 90 }, 60);
  assert.strictEqual(ok, 30); assert.strictEqual(last.status, 429); assert.strictEqual(last.body.error, 'daily_limit');
});
test('v3.1: the config can never raise the cap above 30 (99, 1e9, Infinity-like values are clamped)', async () => {
  for (const v of [31, 99, 1e9]) assert.strictEqual((await sessionsUntilRefused({ dailySessions: v }, 60)).ok, 30, String(v));
  assert.strictEqual((await sessionsUntilRefused({ dailySessions: Infinity }, 60)).ok, 5, 'Infinity is not a finite number: default');
});
test('v3.1: a value below 1 is clamped to 1, fractions are floored, strings/null/objects mean the default', async () => {
  assert.strictEqual((await sessionsUntilRefused({ dailySessions: 0 }, 40)).ok, 1);
  assert.strictEqual((await sessionsUntilRefused({ dailySessions: -4 }, 40)).ok, 1);
  assert.strictEqual((await sessionsUntilRefused({ dailySessions: 7.9 }, 40)).ok, 7);
  for (const v of ['30', true, [], {}]) assert.strictEqual((await sessionsUntilRefused({ dailySessions: v }, 40)).ok, 5, JSON.stringify(v));
});
test('v3.1: raising the cap mid-day applies at once and keeps today\'s counter; lowering back to 5 refuses again', async () => {
  let cfg = {}; const { d } = mk(() => cfg, { readLimits: () => cfg });
  for (let i = 0; i < 5; i++) { adv(d, 20000); assert.strictEqual((await V.createSession(d)).status, 200); V.endSession(d); }
  adv(d, 20000); assert.strictEqual((await V.createSession(d)).body.error, 'daily_limit');   // the situation Michael hit
  cfg = { dailySessions: 30 };
  adv(d, 20000); const r = await V.createSession(d); assert.strictEqual(r.status, 200); assert.strictEqual(r.body.remainingToday, 24, 'counter kept: 6 used of 30');
  V.endSession(d); cfg = {};                                                                  // rollback = remove the key
  adv(d, 20000); assert.strictEqual((await V.createSession(d)).body.error, 'daily_limit');
});
test('v3.1: status and createSession report remainingToday against the configured cap', async () => {
  const { d } = mk({ dailySessions: 30 }); assert.strictEqual(V.status(d).body.remainingToday, 30);
  const r = await V.createSession(d); assert.strictEqual(r.body.remainingToday, 29); assert.strictEqual(V.status(d).body.remainingToday, 29);
  const e = mk({}); assert.strictEqual(V.status(e.d).body.remainingToday, 5);
});
test('v3.1: a bigger daily cap does not weaken the other guards (minute budget, cooldown, one active session, auth, origin, kill switch)', async () => {
  const c = { dailySessions: 30 };
  { const { d } = mk(c); await V.createSession(d); adv(d, 20000); assert.strictEqual((await V.createSession(d)).body.error, 'busy'); }
  { const { d } = mk(c); await V.createSession(d); V.endSession(d); adv(d, 1000); assert.strictEqual((await V.createSession(d)).body.error, 'cooldown'); }
  { const { d } = mk({ ...c, dailyMinutes: 1 }); d.now += 0; await V.createSession(d); for (let i = 0; i < 4; i++) { adv(d, 15000); V.ping(d); } V.endSession(d); adv(d, 20000); assert.strictEqual((await V.createSession(d)).body.error, 'daily_minutes'); }
  { const { d } = mk(c, { headers: { ...H, 'x-mcp-token': 'wrong' } }); assert.strictEqual((await V.createSession(d)).status, 401); }
  { const { d } = mk(c, { headers: { ...H, origin: 'https://evil.example' } }); assert.strictEqual((await V.createSession(d)).status, 403); }
  { const { d, st } = mk(c, { killed: () => true }); assert.strictEqual((await V.createSession(d)).body.error, 'disabled'); assert.strictEqual(st.upstream, 0); }
});
