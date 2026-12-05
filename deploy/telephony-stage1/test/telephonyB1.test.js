'use strict';
// B1: Telnyx number -> ElevenLabs SIP trunk -> phone agent. Payloads use the documented init-webhook shape
// (caller_id, called_number, agent_id, call_sid, conversation_id; SIP may add call_id/sip_headers) and the exact
// take_message tool body (call_id={{system__call_sid}}, conversation_id={{system__conversation_id}}).
// No network, no provider, no ElevenLabs call, no cost.
const test = require('node:test'), assert = require('node:assert'), crypto = require('crypto');
const T = require('../telephony.js');
const GW = 'g'.repeat(40), TOOL = 't'.repeat(40), WH = 'whsec_' + 'w'.repeat(30);
const OWNER = '+972501111111', MAYA = '+97233000001', CALLER = '+972504444444';
const AGENT = 'agent_8001m92cek3sea5shenwnwmmemcn', BROWSER = 'agent_2501m8shh0jeetftx3jgemhscsbw';
const T0 = Date.UTC(2026, 11, 7, 9, 0, 0);
function env() {
  const st = { v: null, pushes: [], logs: [] };
  const d = {
    now: T0, headers: { 'x-tel-tool-token': TOOL }, readGatewayToken: () => GW, readToolToken: () => TOOL, readWebhookSecret: () => WH, readTwilioAuth: () => '',
    killed: () => false, readState: () => (st.v ? JSON.parse(JSON.stringify(st.v)) : null), writeState: (s) => { st.v = JSON.parse(JSON.stringify(s)); },
    push: async (p) => { st.pushes.push(p); }, log: (e) => st.logs.push(e), adapter: T.sipAdapter(),
  };
  const owner = { ...d, headers: { 'x-mcp-token': GW, origin: 'https://michael1986.com', host: 'michael1986.com' } };
  assert.strictEqual(T.setConfig(owner, { settings: { ownerNumber: OWNER, mayaNumber: MAYA, phoneAgentId: AGENT, messageNotify: 'urgent' } }).status, 200);
  return { d, st };
}
const sign = (raw, t) => 't=' + t + ',v0=' + crypto.createHmac('sha256', WH).update(t + '.' + raw).digest('hex');
const initBody = (o = {}) => ({ caller_id: CALLER, called_number: MAYA, agent_id: AGENT, call_sid: 'sipcall-abc', conversation_id: 'conv_b1', sip_headers: { 'X-Telnyx-Leg': 'x' }, ...o });
const postRaw = (o = {}) => JSON.stringify({ type: 'post_call_transcription', data: { agent_id: AGENT, conversation_id: 'conv_b1', transcript: [{ role: 'agent', message: 'שלום' }, { role: 'user', message: 'הודעה' }], analysis: { transcript_summary: 'השאיר הודעה' }, metadata: { call_duration_secs: 70, cost_fiat: 0.11, phone_call: { type: 'sip_trunking', external_number: CALLER, call_sid: 'sipcall-abc' } }, ...o } });

test('B1 documented flow: init -> take_message (tool body) -> signed post-call; one call, one message, cost counted once', async () => {
  const e = env();
  const r = T.init(e.d, initBody());
  assert.strictEqual(r.status, 200); assert.strictEqual(r.body.type, 'conversation_initiation_client_data'); assert.strictEqual(r.body.dynamic_variables.caller_kind, 'unknown');
  assert.strictEqual(T.takeMessage(e.d, { call_id: 'sipcall-abc', conversation_id: 'conv_b1', name: 'דני', subject: 'רכב', callback: '', urgency: 'normal', text: 'הרכב מוכן' }).status, 200);
  const raw = postRaw(), t = Math.floor(T0 / 1000);
  assert.strictEqual(T.postCall(e.d, raw, { 'elevenlabs-signature': sign(raw, t) }).status, 200);
  assert.strictEqual(T.postCall(e.d, raw, { 'elevenlabs-signature': sign(raw, t) }).status === 200, true); // replay is harmless
  const calls = Object.values(e.st.v.calls);
  assert.strictEqual(calls.length, 1); assert.strictEqual(e.st.v.messages.length, 1);
  assert.strictEqual(e.st.v.messages[0].callback, CALLER); assert.strictEqual(e.st.v.usage.callsToday, 1);
  assert.ok(Math.abs(e.st.v.usage.costMonthUsd - 0.11) < 1e-9, 'cost once');
  await new Promise((r2) => setImmediate(r2)); assert.strictEqual(e.st.pushes.length, 0, 'normal message: no push');
});

test('B1: empty call_sid (provider id missing) still works through conversation_id; init with no id at all refuses safely', () => {
  const e = env();
  assert.strictEqual(T.init(e.d, initBody({ call_sid: '' })).body.dynamic_variables.caller_kind, 'unknown');
  assert.strictEqual(T.takeMessage(e.d, { call_id: '', conversation_id: 'conv_b1', name: 'x', urgency: 'high' }).status, 200);
  const f = env();
  assert.strictEqual(T.init(f.d, initBody({ call_sid: '', conversation_id: '' })).body.dynamic_variables.caller_kind, 'service_off');
});

test('B1 auth: placeholder or wrong tool token is refused on init and take_message (nothing stored)', () => {
  for (const bad of ['', 'PLACEHOLDER-NOT-SET-replace-with-server-token', 'x'.repeat(40)]) {
    const e = env(); const d = { ...e.d, headers: { 'x-tel-tool-token': bad } };
    assert.strictEqual(T.init(d, initBody()).status, 401); assert.strictEqual(T.takeMessage(d, { call_id: 'sipcall-abc' }).status, 401);
    assert.deepStrictEqual(Object.keys(e.st.v.calls), []);
  }
});

test('B1 limits: 2nd concurrent call, 21st call of the day and monthly budget all get service_busy', () => {
  const e = env(); T.init(e.d, initBody());
  assert.strictEqual(T.init(e.d, initBody({ call_sid: 's2', conversation_id: 'c2' })).body.dynamic_variables.refuse_reason, 'busy');
  const d = env(); d.st.v.usage.callsToday = 20; d.st.v.usage.day = new Date(T0).toISOString().slice(0, 10);
  const rd = T.init(d.d, initBody()).body.dynamic_variables; assert.strictEqual(rd.caller_kind, 'service_busy');
  const b = env(); b.st.v.usage.costMonthUsd = 999;
  assert.strictEqual(T.init(b.d, initBody()).body.dynamic_variables.caller_kind, 'service_busy');
});

test('B1 privacy: browser Maya post-call never recorded; phone data purged after 30 days', () => {
  const e = env(); const t = Math.floor(T0 / 1000);
  const web = JSON.stringify({ data: { agent_id: BROWSER, conversation_id: 'conv_web', metadata: { cost_fiat: 0.2 } } });
  assert.strictEqual(T.postCall(e.d, web, { 'elevenlabs-signature': sign(web, t) }).body.ignored, 'not_a_phone_call');
  T.init(e.d, initBody()); T.takeMessage(e.d, { call_id: 'sipcall-abc', name: 'x' });
  const later = { ...e.d, now: T0 + 31 * 86400000 };
  T.sweep(later);
  assert.deepStrictEqual(Object.keys(e.st.v.calls), []); assert.strictEqual(e.st.v.messages.length, 0);
});

test('B1 number switch: change only the setting; calls to the new number work, agent id and history unchanged, no code involved', () => {
  const e = env(); T.init(e.d, initBody()); T.takeMessage(e.d, { call_id: 'sipcall-abc', name: 'x' });
  const owner = { ...e.d, headers: { 'x-mcp-token': GW, origin: 'https://michael1986.com', host: 'michael1986.com' } };
  assert.strictEqual(T.setConfig(owner, { settings: { mayaNumber: '053-1234567' } }).status, 200);
  assert.strictEqual(e.st.v.settings.mayaNumber, '+972531234567'); assert.strictEqual(e.st.v.settings.phoneAgentId, AGENT);
  e.st.v.calls['sipcall-abc'].state = 'ended';
  const r = T.init({ ...e.d, now: T0 + 60000 }, initBody({ called_number: '+972531234567', call_sid: 'sip-2', conversation_id: 'conv_2' }));
  assert.strictEqual(r.body.dynamic_variables.caller_kind, 'unknown'); assert.strictEqual(e.st.v.messages.length, 1);
  assert.strictEqual(T.setConfig(owner, { settings: { mayaNumber: OWNER } }).status, 400, 'owner number can never become Maya');
  assert.strictEqual(T.setConfig(owner, { settings: { mayaNumber: 'abc' } }).status, 400);
});

test('B1 switch ON: SIP needs only Maya\'s number (no personal number); a transfer-capable provider still needs the owner number', () => {
  const owner = (d) => ({ ...d, headers: { 'x-mcp-token': GW, origin: 'https://michael1986.com', host: 'michael1986.com' } });
  const e = env(); let sw = null; e.d.setSwitch = (on) => { sw = on; };
  assert.strictEqual(T.setConfig(owner(e.d), { settings: { ownerNumber: '' } }).status, 200);
  assert.strictEqual(T.setSwitch(owner(e.d), { on: true }).status, 200); assert.strictEqual(sw, true);
  assert.strictEqual(T.setConfig(owner(e.d), { settings: { mayaNumber: '' } }).status, 200);
  sw = null; assert.strictEqual(T.setSwitch(owner(e.d), { on: true }).body.error, 'not_configured'); assert.strictEqual(sw, null);
  const m = env(); m.d.adapter = T.mockAdapter({}); m.d.setSwitch = () => {};
  assert.strictEqual(T.setConfig(owner(m.d), { settings: { ownerNumber: '' } }).status, 200);
  assert.strictEqual(T.setSwitch(owner(m.d), { on: true }).body.error, 'not_configured', 'transfer target required when transfer exists');
});

test('B1 number switch keeps everything else: calls, messages, contacts, agent, notify setting; webhook handlers are number-free', () => {
  const owner = (d) => ({ ...d, headers: { 'x-mcp-token': GW, origin: 'https://michael1986.com', host: 'michael1986.com' } });
  const e = env(); T.init(e.d, initBody()); T.takeMessage(e.d, { call_id: 'sipcall-abc', name: 'x' });
  assert.strictEqual(T.setConfig(owner(e.d), { contacts: [{ number: '+972502222222', name: 'אמא', kind: 'vip' }] }).status, 200);
  const before = JSON.stringify({ c: e.st.v.calls, m: e.st.v.messages, k: e.st.v.contacts, a: e.st.v.settings.phoneAgentId, n: e.st.v.settings.messageNotify });
  assert.strictEqual(T.setConfig(owner(e.d), { settings: { mayaNumber: '+972531234567' } }).status, 200);
  assert.strictEqual(JSON.stringify({ c: e.st.v.calls, m: e.st.v.messages, k: e.st.v.contacts, a: e.st.v.settings.phoneAgentId, n: e.st.v.settings.messageNotify }), before);
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'telephony.js'), 'utf8');
  assert.ok(!/\+?972\d{8,9}/.test(src.replace(/\/\/.*$/gm, '')), 'no phone number literal in module code');
});
