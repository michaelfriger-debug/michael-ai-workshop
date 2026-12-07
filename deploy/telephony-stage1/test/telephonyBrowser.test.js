'use strict';
// v3.3: take_message for browser conversations. Fake verifier, no network, no ElevenLabs call, no cost.
const test = require('node:test'), assert = require('node:assert');
const T = require('../telephony.js');
const GW = 'g'.repeat(40), TOOL = 't'.repeat(40), AGENT = 'agent_2501m8shh0jeetftx3jgemhscsbw', T0 = Date.UTC(2026, 11, 8, 9, 0, 0);
function env(over = {}) {
  const st = { v: null, pushes: [], logs: [], verifies: [] };
  const conv = over.conv || (() => ({ agentId: AGENT, startedAt: T0 - 120000, isPhone: false, userTurns: 5 }));
  const d = {
    now: T0, headers: { 'x-tel-tool-token': TOOL }, readGatewayToken: () => GW, readToolToken: () => TOOL, readWebhookSecret: () => 'x'.repeat(40), readTwilioAuth: () => 'y'.repeat(30),
    killed: () => true, browserKilled: () => false, readState: () => (st.v ? JSON.parse(JSON.stringify(st.v)) : null), writeState: (s) => { st.v = JSON.parse(JSON.stringify(s)); },
    push: async (p) => { st.pushes.push(p); }, log: (e) => st.logs.push(e), adapter: T.mockAdapter({}),
    verifyConversation: async (id) => { st.verifies.push(id); return conv(id); }, ...over.d,
  };
  return { d, st };
}
const owner = (d) => ({ ...d, headers: { 'x-mcp-token': GW, origin: 'https://michael1986.com', host: 'michael1986.com' } });
function configure(e, agent = AGENT) {
  const r = T.setConfig(owner(e.d), { settings: { ownerNumber: '+972501111111', mayaNumber: '+97233333333', browserAgentId: agent } });
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));
}
const msg = (o = {}) => ({ conversation_id: 'conv_ABCDEFGH12345678', name: 'דני', subject: 'לחזור אליי', urgency: 'normal', callback: '050-1234567', ...o });

test('browser message: verified conversation is stored once, shown in messages, no call record created', async () => {
  const e = env(); configure(e);
  const r = await T.takeBrowserMessage(e.d, msg()); assert.strictEqual(r.status, 200); assert.strictEqual(r.body.ok, true);
  assert.strictEqual(e.st.v.messages.length, 1); const m = e.st.v.messages[0];
  assert.strictEqual(m.source, 'browser'); assert.strictEqual(m.convId, 'conv_ABCDEFGH12345678'); assert.strictEqual(m.callback, '+972501234567');
  assert.deepStrictEqual(Object.keys(e.st.v.calls), []); assert.strictEqual(e.st.v.usage.callsToday, 0);
  assert.strictEqual(T.overview(owner(e.d), {}).body.messages.length, 1); // visible in the existing messages tab
});
test('duplicate: same conversation twice (sequential and concurrent) stores exactly one message', async () => {
  const e = env(); configure(e);
  const [a, b] = await Promise.all([T.takeBrowserMessage(e.d, msg()), T.takeBrowserMessage(e.d, msg())]);
  assert.deepStrictEqual([a.status, b.status], [200, 200]); assert.strictEqual(e.st.v.messages.length, 1);
  const c = await T.takeBrowserMessage(e.d, msg()); assert.strictEqual(c.body.duplicate, true); assert.strictEqual(e.st.v.messages.length, 1);
  assert.strictEqual(e.st.verifies.length >= 1, true);
});
test('auth: wrong or missing tool token is refused before anything else; token alone cannot store without a verified conversation', async () => {
  const e = env(); configure(e);
  assert.strictEqual((await T.takeBrowserMessage({ ...e.d, headers: { 'x-tel-tool-token': 'z'.repeat(40) } }, msg())).status, 401);
  assert.strictEqual((await T.takeBrowserMessage({ ...e.d, headers: {} }, msg())).status, 401);
  assert.strictEqual(e.st.verifies.length, 0);
  const n = env({ conv: () => null }); configure(n);
  const r = await T.takeBrowserMessage(n.d, msg()); assert.deepStrictEqual([r.status, r.body.pending], [200, true]); assert.strictEqual(n.st.v.messages.length, 0, 'not a confirmed message'); assert.strictEqual(n.st.v.pending.length, 1); assert.strictEqual(n.st.pushes.length, 0, 'no normal notification');
});
test('verification: certain negatives are refused (nothing kept); not-yet-known cases are kept as pending, never lost', async () => {
  const neg = [{ agentId: 'agent_8001m92cek3sea5shenwnwmmemcn' }, { isPhone: true }, { startedAt: T0 - 21 * 60000 }, { startedAt: T0 + 5 * 60000 }, { agentId: undefined }];
  for (const o of neg) {
    const e = env({ conv: () => ({ agentId: AGENT, startedAt: T0 - 60000, isPhone: false, userTurns: 3, ...o }) }); configure(e);
    const r = await T.takeBrowserMessage(e.d, msg()); assert.strictEqual(r.status, 403, JSON.stringify(o)); assert.strictEqual(e.st.v.messages.length, 0); assert.strictEqual(e.st.v.pending.length, 0);
  }
  for (const o of [{ userTurns: 0 }, { startedAt: NaN }]) {
    const e = env({ conv: () => ({ agentId: AGENT, startedAt: T0 - 60000, isPhone: false, userTurns: 3, ...o }) }); configure(e);
    const r = await T.takeBrowserMessage(e.d, msg()); assert.strictEqual(r.status, 200, JSON.stringify(o)); assert.strictEqual(r.body.pending, true); assert.strictEqual(e.st.v.messages.length, 0); assert.strictEqual(e.st.v.pending.length, 1);
  }
});
test('input: bad conversation id shape, empty message, not configured, no verifier', async () => {
  const e = env(); configure(e);
  for (const id of ['', 'abc', 'conv_', '../x', 'conv_ab cd', 'x'.repeat(200), null]) assert.strictEqual((await T.takeBrowserMessage(e.d, msg({ conversation_id: id }))).status, 400);
  assert.strictEqual((await T.takeBrowserMessage(e.d, msg({ subject: '', text: '' }))).status, 400); assert.strictEqual(e.st.v.messages.length, 0);
  const n = env(); assert.strictEqual((await T.takeBrowserMessage(n.d, msg())).status, 503); // browserAgentId not set
  const v = env({ d: { verifyConversation: undefined } }); configure(v); assert.strictEqual((await T.takeBrowserMessage(v.d, msg())).status, 503);
});
test('browser switch OFF (or missing/broken = fail closed): nothing stored, verifier never called', async () => {
  const e = env({ d: { browserKilled: () => true } }); configure(e);
  assert.strictEqual((await T.takeBrowserMessage(e.d, msg())).status, 503); assert.strictEqual(e.st.verifies.length, 0);
  for (const bk of [undefined, () => { throw new Error('fs'); }]) { const f = env({ d: { browserKilled: bk } }); configure(f); assert.strictEqual((await T.takeBrowserMessage(f.d, msg())).status, 503); assert.strictEqual(f.st.verifies.length, 0); }
});
test('verifier down: message is kept as pending (not lost), health event, stored once the verifier works again', async () => {
  let down = true; const e = env({ conv: () => { if (down) throw new Error('net'); return { agentId: AGENT, startedAt: T0 - 1000, isPhone: false, userTurns: 2 }; } }); configure(e);
  const r = await T.takeBrowserMessage(e.d, msg()); assert.deepStrictEqual([r.status, r.body.pending], [200, true]); assert.strictEqual(e.st.v.messages.length, 0); assert.ok(e.st.v.health.events.browser_verify_error);
  down = false; assert.strictEqual((await T.takeBrowserMessage(e.d, msg())).body.duplicate, true, 'same conversation: no second copy');
  await T.sweepPending({ ...e.d, now: T0 + 61000 }); assert.strictEqual(e.st.v.messages.length, 1); assert.strictEqual(e.st.v.pending.length, 0);
});
test('daily caps: 10 stored messages, 40 verification attempts; counters reset next day; one phone-agent call is unaffected', async () => {
  const e = env(); configure(e);
  for (let i = 0; i < 10; i++) assert.strictEqual((await T.takeBrowserMessage(e.d, msg({ conversation_id: 'conv_AAAAAAAA' + String(1000 + i) }))).status, 200);
  assert.strictEqual((await T.takeBrowserMessage(e.d, msg({ conversation_id: 'conv_AAAAAAAA9999' }))).status, 429);
  const nx = { ...e.d, now: T0 + 86400000 + 3600000, verifyConversation: async () => ({ agentId: AGENT, startedAt: T0 + 86400000 + 3500000, isPhone: false, userTurns: 1 }) };
  assert.strictEqual((await T.takeBrowserMessage(nx, msg({ conversation_id: 'conv_AAAAAAAA9999' }))).status, 200); // next day: counters reset
  assert.strictEqual(e.st.v.usage.browserMsgsToday, 1);
  const f = env({ conv: () => ({ agentId: 'agent_8001m92cek3sea5shenwnwmmemcn', startedAt: T0 - 1000, isPhone: false, userTurns: 2 }) }); configure(f);
  for (let i = 0; i < 40; i++) assert.strictEqual((await T.takeBrowserMessage(f.d, msg({ conversation_id: 'conv_BBBBBBBB' + String(1000 + i) }))).status, 403);
  assert.strictEqual((await T.takeBrowserMessage(f.d, msg({ conversation_id: 'conv_BBBBBBBB9999' }))).status, 429); assert.strictEqual(f.st.verifies.length, 40);
});
test('privacy: card-like and ID-like numbers in a browser message are masked before storage', async () => {
  const e = env(); configure(e);
  await T.takeBrowserMessage(e.d, msg({ subject: 'כרטיס 4580 1234 5678 9010', text: 'ת.ז. 123456789' }));
  const m = e.st.v.messages[0]; assert.ok(!/4580\s?1234\s?5678\s?9010/.test(m.subject)); assert.ok(!/123456789/.test(m.text));
});
test('phone path unchanged: takeMessage for a phone call still works and is not counted as browser', async () => {
  const e = env({ d: { killed: () => false } }); configure(e);
  T.init(e.d, { call_sid: 'CA1', caller_id: '+972504444444', called_number: '+97233333333' });
  const r = T.takeMessage(e.d, { call_id: 'CA1', name: 'דני', subject: 'x', urgency: 'normal' }); assert.strictEqual(r.status, 200);
  assert.strictEqual(e.st.v.messages[0].source, 'tool'); assert.strictEqual(e.st.v.usage.browserMsgsToday, 0);
});
test('setConfig: browserAgentId must look like an agent id; empty clears it', () => {
  const e = env();
  assert.strictEqual(T.setConfig(owner(e.d), { settings: { browserAgentId: 'bad id' } }).status, 400);
  assert.strictEqual(T.setConfig(owner(e.d), { settings: { browserAgentId: AGENT } }).status, 200);
  assert.strictEqual(T.setConfig(owner(e.d), { settings: { browserAgentId: '' } }).status, 200); assert.strictEqual(e.st.v.settings.browserAgentId, '');
});
test('old state file without the new fields loads and works', async () => {
  const e = env(); configure(e); const v = e.st.v; delete v.bconv; delete v.usage.browserMsgsToday; delete v.usage.browserTriesToday; delete v.settings.browserAgentId; e.st.v = v;
  assert.strictEqual((await T.takeBrowserMessage(e.d, msg())).status, 503);
});
test('parseConversation: real ElevenLabs shape; phone sources and junk are not browser', () => {
  const j = { agent_id: AGENT, metadata: { start_time_unix_secs: 1796636471, conversation_initiation_source: 'js_sdk' }, transcript: [{ role: 'agent', message: 'שלום' }, { role: 'user', message: 'היי' }, { role: 'user', message: '' }] };
  assert.deepStrictEqual(T.parseConversation(j), { agentId: AGENT, startedAt: 1796636471000, isPhone: false, userTurns: 1 });
  assert.strictEqual(T.parseConversation({ ...j, metadata: { ...j.metadata, conversation_initiation_source: 'twilio' } }).isPhone, true);
  assert.strictEqual(T.parseConversation({ ...j, metadata: { ...j.metadata, phone_call: { type: 'sip_trunking' } } }).isPhone, true);
  assert.strictEqual(T.parseConversation({ ...j, metadata: { start_time_unix_secs: 1 } }).isPhone, true);
  assert.strictEqual(T.parseConversation({ ...j, transcript: undefined }).userTurns, 0);
  for (const bad of [null, undefined, 'x', 5]) assert.strictEqual(T.parseConversation(bad), null);
});
test('independent switches: phone service OFF does not block browser messages, and browser ON does not turn the phone service on', async () => {
  const e = env(); configure(e); // killed() = true (phone OFF), browserKilled() = false (browser ON)
  assert.strictEqual((await T.takeBrowserMessage(e.d, msg())).status, 200); assert.strictEqual(T.overview(owner(e.d)).body.messages.length, 1);
  assert.strictEqual(T.init(e.d, { call_sid: 'CA9', caller_id: '+972504444444', called_number: '+97233333333' }).body.dynamic_variables.caller_kind, 'service_off');
  const ov = T.overview(owner(e.d)).body; assert.strictEqual(ov.enabled, false); assert.deepStrictEqual(ov.browserMessages, { enabled: true, agentConfigured: true, pending: 0, unverified: 0 });
});
