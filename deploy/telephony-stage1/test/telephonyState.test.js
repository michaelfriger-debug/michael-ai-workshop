'use strict';
// State-file safety and line release after a call without a post-call report. No network, no provider, no cost.
const test = require('node:test'), assert = require('node:assert'), crypto = require('crypto');
const T = require('../telephony.js');
const GW = 'g'.repeat(40), TOOL = 't'.repeat(40), WH = 'whsec_' + 'w'.repeat(30), MAYA = '+97233000001', AGENT = 'agent_8001m92cek3sea5shenwnwmmemcn';
const T0 = Date.UTC(2026, 11, 7, 9, 0, 0);
function env() {
  T._resetHealthMemory();
  const st = { v: null, writes: 0, pushes: [], readErr: null };
  const d = { now: T0, headers: { 'x-tel-tool-token': TOOL }, readGatewayToken: () => GW, readToolToken: () => TOOL, readWebhookSecret: () => WH, readTwilioAuth: () => '', killed: () => false,
    readState: () => { if (st.readErr) { if (typeof st.readErr === 'function') return st.readErr(); throw st.readErr; } return st.v ? JSON.parse(JSON.stringify(st.v)) : null; },
    writeState: (s) => { st.writes += 1; st.v = JSON.parse(JSON.stringify(s)); }, push: async (p) => { st.pushes.push(p); }, log: () => {}, adapter: T.sipAdapter() };
  const owner = { ...d, headers: { 'x-mcp-token': GW, origin: 'https://michael1986.com', host: 'michael1986.com' } };
  assert.strictEqual(T.setConfig(owner, { settings: { mayaNumber: MAYA, phoneAgentId: AGENT } }).status, 200);
  return { d, st, owner };
}
const tick = () => new Promise((r) => setImmediate(r));
const sign = (raw, t) => 't=' + t + ',v0=' + crypto.createHmac('sha256', WH).update(t + '.' + raw).digest('hex');
const init = (e, id, ms = 0) => T.init({ ...e.d, now: T0 + ms }, { caller_id: '+972504444441', called_number: MAYA, agent_id: AGENT, call_sid: id, conversation_id: 'c_' + id });

test('unreadable state (I/O error, corrupt JSON, wrong type): every entry point fails, nothing is written, owner alerted once per hour', async () => {
  for (const err of [Object.assign(new Error('EIO'), { code: 'EIO' }), new SyntaxError('Unexpected token'), () => 'text', () => [1, 2]]) {
    const e = env(); init(e, 'a'); T.takeMessage(e.d, { call_id: 'a', name: 'x', subject: 'keep' });
    const before = JSON.stringify(e.st.v), w0 = e.st.writes; e.st.readErr = err;
    const raw = JSON.stringify({ data: { agent_id: AGENT, conversation_id: 'c_a', metadata: { phone_call: { call_sid: 'a' } } } });
    for (const call of [() => init(e, 'b'), () => T.takeMessage(e.d, { call_id: 'a' }), () => T.postCall(e.d, raw, { 'elevenlabs-signature': sign(raw, Math.floor(T0 / 1000)) }), () => T.overview(e.owner), () => T.setConfig(e.owner, { settings: { mayaNumber: MAYA } }), () => T.setSwitch({ ...e.owner, setSwitch: () => {} }, { on: true })]) assert.throws(call);
    await assert.rejects(T.sweep(e.d));
    assert.strictEqual(e.st.writes, w0, 'not a single write'); assert.strictEqual(JSON.stringify(e.st.v), before, 'data intact');
    e.st.readErr = null; assert.strictEqual(T.overview(e.owner).body.messages[0].subject, 'keep', 'readable again = everything still there');
  }
  const e = env(); e.st.readErr = new Error('EIO');
  for (let i = 0; i < 5; i++) assert.throws(() => T.overview({ ...e.owner, now: T0 + i * 60000 }));
  assert.throws(() => T.overview({ ...e.owner, now: T0 + 3600000 + 1 })); await tick();
  assert.strictEqual(e.st.pushes.filter((p) => p.tag === 'telhealth-state').length, 2, 'one alert per hour');
});

test('no state file yet (readState null) = fresh start, works normally', () => {
  const e = env(); assert.strictEqual(T.overview(e.owner).status, 200);
});

test('line release: limit = the agent max (300 s); a call without a report holds the slot until 300+90 s, then a new call is accepted', async () => {
  assert.strictEqual(T.LIMITS.maxCallSec, 300);
  const e = env(); init(e, 'a');
  await T.sweep({ ...e.d, now: T0 + 389000 }); assert.strictEqual(init(e, 'b', 389500).body.dynamic_variables.refuse_reason, 'busy', 'still inside limit + grace');
  await T.sweep({ ...e.d, now: T0 + 391000 }); assert.strictEqual(e.st.v.calls.a.state, 'ended'); assert.strictEqual(e.st.v.calls.a.endReason, 'agent_limit');
  assert.strictEqual(init(e, 'c', 392000).body.dynamic_variables.caller_kind, 'unknown', 'slot free after 6.5 min');
  // the late report of call a is still processed: cost counted, message recovered, call c unaffected
  const raw = JSON.stringify({ data: { agent_id: AGENT, conversation_id: 'c_a', transcript: [{ role: 'user', message: 'שלום' }], analysis: { data_collection_results: { subject: { value: 'מאוחר' } } }, metadata: { cost_fiat: 0.06, phone_call: { call_sid: 'a' } } } });
  assert.strictEqual(T.postCall({ ...e.d, now: T0 + 900000 }, raw, { 'elevenlabs-signature': sign(raw, Math.floor((T0 + 900000) / 1000)) }).status, 200);
  assert.strictEqual(e.st.v.messages[0].subject, 'מאוחר'); assert.ok(Math.abs(e.st.v.usage.costMonthUsd - 0.06) < 1e-9);
  assert.strictEqual(e.st.v.calls.c.state, 'screening', 'the new call is untouched');
});

test('a call that ends normally (report arrives) frees the slot immediately', () => {
  const e = env(); init(e, 'a');
  const raw = JSON.stringify({ data: { agent_id: AGENT, conversation_id: 'c_a', metadata: { cost_fiat: 0.01, phone_call: { call_sid: 'a' } } } });
  T.postCall({ ...e.d, now: T0 + 60000 }, raw, { 'elevenlabs-signature': sign(raw, Math.floor((T0 + 60000) / 1000)) });
  assert.strictEqual(init(e, 'b', 61000).body.dynamic_variables.caller_kind, 'unknown');
});
