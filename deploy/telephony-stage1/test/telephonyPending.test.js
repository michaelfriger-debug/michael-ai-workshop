'use strict';
// v3.5: pending (unverified) browser messages. Fake verifier and clock, no network, no ElevenLabs call, no cost.
const test = require('node:test'), assert = require('node:assert');
const T = require('../telephony.js');
const GW = 'g'.repeat(40), TOOL = 't'.repeat(40), AGENT = 'agent_2501m8shh0jeetftx3jgemhscsbw', OTHER = 'agent_8001m92cek3sea5shenwnwmmemcn', T0 = Date.UTC(2026, 11, 8, 9, 0, 0), MIN = 60000, H = 3600000;
const GOOD = (at = T0) => ({ agentId: AGENT, startedAt: at - 30000, isPhone: false, userTurns: 3 });
function env(over = {}) {
  const st = { clock: T0, v: null, pushes: [], logs: [], lookups: [], conv: () => null, phoneOff: true, browserOn: true };
  const d = {
    now: T0, headers: { 'x-tel-tool-token': TOOL }, readGatewayToken: () => GW, readToolToken: () => TOOL, readWebhookSecret: () => 'x'.repeat(40), readTwilioAuth: () => 'y'.repeat(30),
    killed: () => st.phoneOff, browserKilled: () => !st.browserOn, readState: () => (st.v ? JSON.parse(JSON.stringify(st.v)) : null), writeState: (s) => { st.v = JSON.parse(JSON.stringify(s)); },
    push: async (p) => { st.pushes.push(p); }, log: (e) => st.logs.push(e), adapter: T.mockAdapter({}),
    verifyConversation: async (id) => { st.lookups.push({ id, at: st.clock }); const r = st.conv(id); if (r instanceof Error) throw r; return r; }, ...over,
  };
  st.d = d; return { d, st, at: (ms, extra = {}) => { st.clock = T0 + ms; return { ...d, now: T0 + ms, ...extra }; } };
}
const owner = (d) => ({ ...d, headers: { 'x-mcp-token': GW, origin: 'https://michael1986.com', host: 'michael1986.com' } });
const msg = (o = {}) => ({ conversation_id: 'conv_ABCDEFGH12345678', name: 'דני', subject: 'לחזור אליי', urgency: 'normal', callback: '050-1234567', text: 'שלום', ...o });
function configure(e) { assert.strictEqual(T.setConfig(owner(e.d), { settings: { ownerNumber: '+972501111111', mayaNumber: '+97233333333', browserAgentId: AGENT } }).status, 200); }
const pend = async (e, o) => { e.st.clock = T0; const r = await T.takeBrowserMessage(e.d, msg(o)); assert.deepStrictEqual([r.status, r.body.pending], [200, true]); e.st.lookups.length = 0; return r; };

test('pending: kept securely, not a confirmed message, no normal notification, visible to the owner only', async () => {
  const e = env(); configure(e); e.st.conv = () => null; await pend(e, { urgency: 'high' });
  assert.strictEqual(e.st.v.messages.length, 0); assert.strictEqual(e.st.pushes.length, 0, 'high urgency too: nothing is pushed while unverified');
  const ov = T.overview(owner(e.d)).body; assert.strictEqual(ov.messages.length, 0); assert.strictEqual(ov.pendingMessages.length, 1);
  assert.deepStrictEqual([ov.pendingMessages[0].state, ov.browserMessages.pending, ov.browserMessages.unverified], ['pending', 1, 0]);
  assert.strictEqual(T.overview({ ...e.d, headers: {} }).status, 401);
});
test('verified later: moves to messages once, notifies per the normal rules, same conversation cannot be added twice', async () => {
  const e = env(); configure(e); await pend(e, { urgency: 'high' });
  await T.sweepPending(e.at(30 * 1000)); assert.strictEqual(e.st.lookups.length, 0, 'too early: backoff not elapsed');
  e.st.conv = () => GOOD(T0); await T.sweepPending(e.at(61 * 1000)); await new Promise((r) => setImmediate(r));
  assert.strictEqual(e.st.v.messages.length, 1); assert.strictEqual(e.st.v.pending.length, 0); assert.ok(e.st.v.messages[0].verifiedAt); assert.strictEqual(e.st.v.messages[0].source, 'browser'); assert.strictEqual(e.st.v.messages[0].complete, true);
  assert.strictEqual(e.st.pushes.length, 1, 'urgent verified message is pushed now'); assert.strictEqual(e.st.v.usage.browserMsgsToday, 1);
  assert.strictEqual((await T.takeBrowserMessage(e.at(2 * MIN), msg())).body.duplicate, true); assert.strictEqual(e.st.v.messages.length, 1);
  await T.sweepPending(e.at(10 * MIN)); assert.strictEqual(e.st.v.messages.length, 1);
});
test('retries back off (1,2,5,10,30,60 min then hourly): a 24 h outage costs a few dozen lookups, never one per sweep', async () => {
  const e = env(); configure(e); await pend(e);
  for (let m = 1; m <= 24 * 60; m++) await T.sweepPending(e.at(m * MIN + 59 * 1000 * 0)); // a sweep every minute for a day
  assert.ok(e.st.lookups.length >= 20 && e.st.lookups.length <= 35, 'lookups: ' + e.st.lookups.length);
  const gaps = e.st.lookups.map((x) => x.at).map((t, i, a) => (i ? t - a[i - 1] : t - T0)); assert.ok(gaps[0] >= MIN && gaps[1] >= 2 * MIN && gaps[2] >= 5 * MIN && gaps[3] >= 10 * MIN && gaps[4] >= 30 * MIN && gaps[5] >= 60 * MIN, JSON.stringify(gaps.slice(0, 6)));
});
test('transient failures (not found yet, no transcript yet, ElevenLabs down) keep it pending; a certain negative removes it; none becomes "unverified" early', async () => {
  const e = env(); configure(e); await pend(e);
  for (const [i, c] of [() => new Error('net'), () => ({ ...GOOD(T0), userTurns: 0 }), () => null].entries()) { e.st.conv = c; await T.sweepPending(e.at((i + 1) * 5 * MIN)); assert.strictEqual(e.st.v.pending.length, 1); assert.strictEqual(e.st.v.pending[0].state, 'pending'); }
  assert.ok(e.st.v.health.events.browser_verify_error); assert.strictEqual(e.st.v.messages.length, 0);
  e.st.conv = () => ({ ...GOOD(T0), agentId: OTHER }); await T.sweepPending(e.at(3 * H)); assert.strictEqual(e.st.v.pending.length, 0, 'conversation of another agent: certain no'); assert.strictEqual(e.st.v.messages.length, 0);
});
test('24 h without verification: marked unverified (not deleted, not a normal message), alert once, no more lookups; owner can accept or discard', async () => {
  const e = env(); configure(e); await pend(e); await pend(e, { conversation_id: 'conv_ZZZZZZZZ00000002', subject: 'שנייה' });
  e.st.conv = () => null; await T.sweepPending(e.at(25 * H));
  assert.deepStrictEqual(e.st.v.pending.map((p) => p.state), ['unverified', 'unverified']); assert.strictEqual(e.st.v.messages.length, 0); assert.ok(e.st.v.health.events.browser_unverified);
  const n = e.st.lookups.length; await T.sweepPending(e.at(26 * H)); assert.strictEqual(e.st.lookups.length, n, 'unverified is not looked up again');
  const ov = T.overview(owner(e.at(26 * H))).body; assert.deepStrictEqual([ov.browserMessages.pending, ov.browserMessages.unverified], [0, 2]);
  const [a, b] = e.st.v.pending.map((p) => p.id), od = owner(e.at(26 * H));
  assert.strictEqual(T.pendingAction({ ...e.d, headers: {} }, { id: a, action: 'accept' }).status, 401); assert.strictEqual(T.pendingAction(od, { id: 'nope', action: 'accept' }).status, 404); assert.strictEqual(T.pendingAction(od, { id: a, action: 'x' }).status, 400);
  assert.strictEqual(T.pendingAction(od, { id: a, action: 'accept' }).status, 200); assert.strictEqual(e.st.v.messages.length, 1); assert.strictEqual(e.st.v.messages[0].ownerAccepted, true); assert.ok(!e.st.v.messages[0].verifiedAt);
  assert.strictEqual(T.pendingAction(od, { id: b, action: 'discard' }).status, 200); assert.strictEqual(e.st.v.pending.length, 0); assert.strictEqual(e.st.v.messages.length, 1);
});
test('controlled deletion: unverified messages are purged with the 30-day retention, not before', async () => {
  const e = env(); configure(e); await pend(e); await T.sweepPending(e.at(25 * H));
  T.overview(owner(e.at(29 * 86400000))); assert.strictEqual(e.st.v.pending.length, 1, 'still there on day 29');
  T.overview(owner(e.at(31 * 86400000))); assert.strictEqual(e.st.v.pending.length, 0, 'purged after the retention period');
});
test('quotas: 10 pending per day, queue of 30, tries per sweep and per day are bounded, duplicates not counted', async () => {
  const e = env(); configure(e);
  for (let i = 0; i < 10; i++) await pend(e, { conversation_id: 'conv_QQQQQQQQ' + String(1000 + i) });
  assert.strictEqual((await T.takeBrowserMessage(e.d, msg({ conversation_id: 'conv_QQQQQQQQ9999' }))).status, 429);
  assert.strictEqual((await T.takeBrowserMessage(e.d, msg({ conversation_id: 'conv_QQQQQQQQ1000' }))).body.duplicate, true);
  e.st.lookups.length = 0; await T.sweepPending(e.at(2 * MIN)); assert.strictEqual(e.st.lookups.length, T.LIMITS.pendingPerSweep, 'at most 3 lookups per sweep');
  const q = env(); configure(q); q.st.v.pending = Array.from({ length: 30 }, (_, i) => ({ id: 'p' + i, convId: 'conv_FILLFILL' + String(1000 + i), at: T0, state: 'pending', tries: 1, nextAt: T0 + MIN, subject: 's', text: '' })); q.d.writeState(q.st.v);
  assert.strictEqual((await T.takeBrowserMessage(q.d, msg())).status, 429, 'queue full');
  const c = env(); configure(c); await pend(c); const s = JSON.parse(JSON.stringify(c.st.v)); s.usage.pendingTriesToday = T.LIMITS.pendingTriesPerDay; c.st.v = s;
  await T.sweepPending(c.at(2 * MIN)); assert.strictEqual(c.st.lookups.length, 0, 'daily lookup budget spent');
});
test('independent of the phone/SIP switch; browser switch OFF stops all lookups but keeps the data', async () => {
  const e = env(); configure(e); assert.strictEqual(e.st.phoneOff, true); await pend(e); e.st.conv = () => GOOD(T0);
  e.st.browserOn = false; await T.sweepPending(e.at(2 * MIN)); assert.strictEqual(e.st.lookups.length, 0); assert.strictEqual(e.st.v.pending.length, 1);
  e.st.browserOn = true; const r = await T.sweep(e.at(3 * MIN)); assert.strictEqual(r.status, 200); assert.strictEqual(e.st.v.messages.length, 1, 'the regular sweep verifies it with the phone service OFF');
});
test('crash and restart: state survives, lookups resume, a lookup that crashed mid-way is counted, nothing is duplicated or lost', async () => {
  const e = env(); configure(e); await pend(e); const saved = JSON.stringify(e.st.v);
  const crash = new Error('process killed'); e.st.conv = () => crash; await T.sweepPending(e.at(61 * 1000));
  const after = JSON.parse(JSON.stringify(e.st.v)); assert.strictEqual(after.usage.pendingTriesToday, 1); assert.strictEqual(after.pending[0].tries, 2);
  // "restart": a brand-new environment reading only the persisted JSON
  const f = env(); f.st.v = JSON.parse(JSON.stringify(after)); f.st.conv = () => GOOD(T0);
  await T.sweepPending(f.at(10 * MIN)); assert.strictEqual(f.st.v.messages.length, 1); assert.strictEqual(f.st.v.pending.length, 0);
  assert.strictEqual((await T.takeBrowserMessage(f.at(11 * MIN), msg())).body.duplicate, true); assert.strictEqual(f.st.v.messages.length, 1);
  const g = env(); g.st.v = JSON.parse(saved); await T.sweepPending(g.at(MIN + 1)); assert.strictEqual(g.st.v.pending.length, 1, 'old snapshot with no verifier result stays pending');
});
test('race: the owner discards while a lookup is in flight - the message is not resurrected', async () => {
  const e = env(); configure(e); await pend(e);
  e.st.conv = () => { T.pendingAction(owner(e.at(61 * 1000)), { id: e.st.v.pending[0].id, action: 'discard' }); return GOOD(T0); };
  await T.sweepPending(e.at(61 * 1000)); assert.strictEqual(e.st.v.messages.length, 0); assert.strictEqual(e.st.v.pending.length, 0);
});
test('privacy and compatibility: pending text is masked; old state without pending loads; the phone path is untouched', async () => {
  const e = env(); configure(e); await pend(e, { subject: 'כרטיס 4580 1234 5678 9010 ת.ז. 123456789' });
  assert.ok(!/4580\s?1234/.test(JSON.stringify(e.st.v.pending)) && !/123456789/.test(JSON.stringify(e.st.v.pending)));
  const old = env(); configure(old); const v = old.st.v; delete v.pending; delete v.usage.pendingToday; old.st.v = v;
  assert.strictEqual(T.overview(owner(old.d)).body.pendingMessages.length, 0);
  const p = env({ killed: () => false }); configure(p); T.init(p.d, { call_sid: 'CA1', caller_id: '+972504444444', called_number: '+97233333333' });
  assert.strictEqual(T.takeMessage(p.d, { call_id: 'CA1', name: 'דני', subject: 'x', urgency: 'normal' }).status, 200); assert.strictEqual(p.st.v.messages[0].source, 'tool'); assert.strictEqual(p.st.v.pending.length, 0);
});
