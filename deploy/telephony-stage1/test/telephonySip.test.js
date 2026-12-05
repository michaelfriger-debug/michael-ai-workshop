'use strict';
// Stage 0 for a SIP trunk provider (e.g. Telnyx) connected directly to ElevenLabs. Payloads shaped like a SIP call:
// caller ID as a SIP URI, a provider call id ("call_id") and/or only the ElevenLabs conversation id, no Twilio fields.
// No network, no provider, no ElevenLabs call, no cost. Transfer stays impossible (SIP adapter: serverTransfer=false).
const test = require('node:test'), assert = require('node:assert'), crypto = require('crypto');
const T = require('../telephony.js');
const GW = 'g'.repeat(40), TOOL = 't'.repeat(40), WH = 'whsec_' + 'w'.repeat(30);
const OWNER = '+972501111111', MAYA = '+97233333333', VIP = '+972502222222', BAD = '+972509999999', STRANGER = '+972504444444';
const T0 = Date.UTC(2026, 11, 2, 9, 0, 0);
function env(over = {}) {
  const st = { v: null, pushes: [], logs: [] };
  const d = {
    now: T0, headers: { 'x-tel-tool-token': TOOL }, readGatewayToken: () => GW, readToolToken: () => TOOL, readWebhookSecret: () => WH, readTwilioAuth: () => '',
    killed: () => false, readState: () => (st.v ? JSON.parse(JSON.stringify(st.v)) : null), writeState: (s) => { st.v = JSON.parse(JSON.stringify(s)); },
    push: async (p) => { st.pushes.push(p); }, log: (e) => st.logs.push(e), adapter: over.adapter || T.sipAdapter(), ...over.d,
  };
  return { d, st };
}
const owner = (d) => ({ ...d, headers: { 'x-mcp-token': GW, origin: 'https://michael1986.com', host: 'michael1986.com' } });
const configure = (e) => assert.strictEqual(T.setConfig(owner(e.d), { settings: { ownerNumber: OWNER, mayaNumber: MAYA }, contacts: [{ number: VIP, name: 'אמא', kind: 'vip' }, { number: BAD, name: 'ספאם', kind: 'blocked' }] }).status, 200);
const sipInit = (e, caller, extra = {}) => T.init(e.d, { caller_id: caller, call_id: 'sip-1', conversation_id: 'conv_1', agent_id: 'agent_x', ...extra });
const sign = (raw, t, secret = WH) => 't=' + t + ',v0=' + crypto.createHmac('sha256', secret).update(t + '.' + raw).digest('hex');
const kind = (r) => r.body.dynamic_variables.caller_kind;

test('SIP caller ID formats are recognised (E.164, SIP URI, display name + URI, tel:, local 05x); withheld = unknown', () => {
  for (const [raw, want] of [['+972502222222', VIP], ['sip:+972502222222@sip.telnyx.com', VIP], ['"Ima" <sip:0502222222@10.0.0.1;user=phone>', VIP],
    ['tel:+972502222222', VIP], ['<sips:972502222222@x.example>', VIP], ['anonymous', ''], ['Anonymous <sip:anonymous@anonymous.invalid>', ''], ['', ''], ['sip:restricted@x', '']]) {
    assert.strictEqual(T.e164(raw), want, raw);
  }
  const e = env(); configure(e);
  assert.strictEqual(kind(sipInit(e, '"Ima" <sip:0502222222@10.0.0.1;user=phone>')), 'vip');
  const a = env(); configure(a); assert.strictEqual(kind(sipInit(a, 'anonymous')), 'unknown');
});
test('SIP: a blocked caller in URI form is refused (the old parser let it through as unknown)', () => {
  const e = env(); configure(e);
  assert.strictEqual(kind(sipInit(e, 'sip:+972509999999@sip.telnyx.com')), 'blocked');
  assert.strictEqual(e.st.v.calls['sip-1'].state, 'rejected'); assert.strictEqual(e.st.v.usage.callsToday, 0, 'not counted');
});
test('SIP ids: one record per call, reachable by the provider call id AND by the conversation id; duplicates are not counted twice', async () => {
  const e = env(); configure(e);
  sipInit(e, STRANGER); sipInit(e, STRANGER); T.init(e.d, { caller_id: STRANGER, conversation_id: 'conv_1' });
  assert.strictEqual(Object.keys(e.st.v.calls).length, 1); assert.strictEqual(e.st.v.usage.callsToday, 1);
  assert.strictEqual((await T.screen(e.d, { call_id: 'sip-1', name: 'דני', reason: 'תור' })).body.status, 'pending');
  assert.strictEqual((await T.screen(e.d, { call_id: 'conv_1', name: 'דני', reason: 'תור' })).body.status, 'pending', 'same call through the other id');
  assert.strictEqual(e.st.pushes.length, 1, 'one notification');
  assert.strictEqual((await T.screen(e.d, { call_id: 'nope', name: 'x', reason: 'y' })).status, 404);
  const o = env(); configure(o); T.init(o.d, { caller_id: STRANGER, conversation_id: 'conv_only' });
  assert.strictEqual(T.takeMessage(o.d, { conversation_id: 'conv_only', name: 'x', subject: 'y' }).status, 200, 'conversation id alone works');
});
test('SIP full inbound flow: init -> screening -> owner approves -> NO transfer (provider cannot) -> message -> signed post-call closes the call', async () => {
  const e = env(); configure(e);
  assert.strictEqual(kind(sipInit(e, 'sip:+972504444444@sip.telnyx.com')), 'unknown');
  await T.screen(e.d, { call_id: 'conv_1', name: 'דני', reason: 'פגישה' });
  const dec = e.st.v.calls['sip-1'].decision.id;
  assert.strictEqual(T.decide(owner(e.d), { call_id: 'sip-1', decision_id: dec, action: 'approve' }).status, 200);
  const cd = await T.checkDecision(e.d, { call_id: 'conv_1' });
  assert.strictEqual(cd.body.status, 'take_message'); assert.strictEqual(cd.body.note, 'provider_cannot_transfer'); assert.strictEqual(e.st.v.calls['sip-1'].transfers, 0);
  assert.strictEqual(T.takeMessage(e.d, { call_id: 'conv_1', name: 'דני', subject: 'פגישה', callback: '050-4444444' }).status, 200);
  assert.strictEqual(e.st.v.messages.length, 1);
  // post-call for a SIP call: no call_sid, external number as a SIP URI, only the conversation id identifies it
  const raw = JSON.stringify({ type: 'post_call_transcription', data: { conversation_id: 'conv_1', metadata: { call_duration_secs: 42, cost_fiat: 0.06, phone_call: { external_number: 'sip:+972504444444@sip.telnyx.com', type: 'sip_trunking' } }, analysis: { transcript_summary: 'דני ביקש פגישה' }, transcript: [{ role: 'agent', message: 'שלום' }, { role: 'user', message: 'היי' }] } });
  const t = Math.floor(e.d.now / 1000);
  assert.strictEqual(T.postCall(e.d, raw, { 'elevenlabs-signature': sign(raw, t) }).status, 200);
  const c = e.st.v.calls['sip-1'];
  assert.strictEqual(Object.keys(e.st.v.calls).length, 1, 'post-call found the same record, no duplicate');
  assert.strictEqual(c.state, 'ended'); assert.strictEqual(c.durationSec, 42); assert.strictEqual(c.summary, 'דני ביקש פגישה'); assert.strictEqual(c.transcript.length, 2);
  assert.ok(Math.abs(e.st.v.usage.costMonthUsd - 0.06) < 1e-9);
});
test('SIP post-call for a call the engine never saw (init webhook missed): recorded once, caller parsed from the URI', () => {
  const e = env(); configure(e);
  const raw = JSON.stringify({ data: { conversation_id: 'conv_9', metadata: { call_duration_secs: 5, phone_call: { external_number: '"x" <sip:0504444444@h>' } } } });
  const t = Math.floor(e.d.now / 1000);
  T.postCall(e.d, raw, { 'elevenlabs-signature': sign(raw, t) });
  assert.strictEqual(e.st.v.calls.conv_9.from, STRANGER);
});
test('SIP webhooks: forged, tampered, stale, future, replayed and malformed post-call payloads are refused or ignored safely', () => {
  const e = env(); configure(e); sipInit(e, STRANGER);
  const raw = JSON.stringify({ data: { conversation_id: 'conv_1', metadata: { cost_fiat: 0.02 } } }), t = Math.floor(e.d.now / 1000);
  assert.strictEqual(T.postCall(e.d, raw, { 'elevenlabs-signature': sign(raw, t, 'whsec_other_secret_0000000000') }).status, 401);
  assert.strictEqual(T.postCall(e.d, raw + 'x', { 'elevenlabs-signature': sign(raw, t) }).status, 401);
  assert.strictEqual(T.postCall(e.d, raw, { 'elevenlabs-signature': sign(raw, t - 301) }).status, 401);
  assert.strictEqual(T.postCall(e.d, raw, { 'elevenlabs-signature': sign(raw, t + 400) }).status, 401);
  assert.strictEqual(T.postCall(e.d, raw, {}).status, 401);
  const ok = sign(raw, t); T.postCall(e.d, raw, { 'elevenlabs-signature': ok });
  assert.strictEqual(T.postCall(e.d, raw, { 'elevenlabs-signature': ok }).body.duplicate, true);
  assert.ok(Math.abs(e.st.v.usage.costMonthUsd - 0.02) < 1e-9, 'cost counted once');
  const bad = '{not json', tb = t + 1;
  assert.strictEqual(T.postCall({ ...e.d, now: e.d.now + 1000 }, bad, { 'elevenlabs-signature': sign(bad, tb) }).status, 400);
});
test('SIP errors: no tool token, service off, missing ids, limits and a second concurrent call are handled without crashing', () => {
  const e = env(); configure(e);
  assert.strictEqual(T.init({ ...e.d, headers: {} }, { caller_id: STRANGER, call_id: 'x' }).status, 401);
  assert.strictEqual(T.init({ ...e.d, headers: { 'x-tel-tool-token': 'wrong'.repeat(9) } }, { caller_id: STRANGER, call_id: 'x' }).status, 401);
  assert.strictEqual(kind(T.init(e.d, { caller_id: STRANGER })), 'service_off', 'no id at all');
  assert.strictEqual(kind(T.init(e.d, null)), 'service_off');
  const off = env({ d: { killed: () => true } }); configure(off); assert.strictEqual(kind(sipInit(off, STRANGER)), 'service_off');
  sipInit(e, STRANGER);
  const r = T.init(e.d, { caller_id: VIP, call_id: 'sip-2', conversation_id: 'conv_2' });
  assert.strictEqual(kind(r), 'service_busy'); assert.strictEqual(r.body.dynamic_variables.refuse_reason, 'busy');
});
test('SIP loop guard: a call arriving FROM Maya\'s own number (e.g. bounced back by owner forwarding) can never be transferred, even with a provider that could', async () => {
  const e = env({ adapter: T.mockAdapter() }); configure(e);
  T.init(e.d, { caller_id: 'sip:+97233333333@sip.telnyx.com', call_id: 'sip-L', conversation_id: 'conv_L' });
  await T.screen(e.d, { call_id: 'conv_L', name: 'x', reason: 'y' });
  T.decide(owner(e.d), { call_id: 'sip-L', decision_id: e.st.v.calls['sip-L'].decision.id, action: 'approve' });
  await T.checkDecision(e.d, { call_id: 'conv_L' });
  assert.strictEqual(e.st.v.calls['sip-L'].transferBlocked, 'loop_caller_is_owner_or_maya'); assert.strictEqual(e.d.adapter.calls.length, 0, 'no transfer attempted');
});
test('SIP length limit: no server hang-up exists, so the agent max duration is relied on and the slot frees only after limit + grace', async () => {
  const e = env(); configure(e); sipInit(e, STRANGER);
  e.d.now += T.LIMITS.maxCallSec * 1000 + 1000; await T.sweep(e.d); assert.notStrictEqual(e.st.v.calls['sip-1'].state, 'ended');
  e.d.now += 90000; await T.sweep(e.d); assert.strictEqual(e.st.v.calls['sip-1'].endReason, 'agent_limit');
});
test('SIP: transfer stays blocked no matter what the owner clicks; dialing out is not offered (no outbound configured)', () => {
  const cap = T.sipAdapter().capabilities();
  assert.strictEqual(cap.serverTransfer, false); assert.strictEqual(cap.serverHangup, false); assert.strictEqual(cap.outbound, false);
});

test('post-call webhook is workspace-wide: browser voice chats and other agents never become phone calls or cost', () => {
  const e = env(); configure(e);
  assert.strictEqual(T.setConfig(owner(e.d), { settings: { phoneAgentId: 'agent_phone12345' } }).status, 200);
  assert.strictEqual(T.setConfig(owner(e.d), { settings: { phoneAgentId: 'bad id' } }).status, 400);
  const t = Math.floor(e.d.now / 1000);
  const web = JSON.stringify({ data: { agent_id: 'agent_2501m8shh0jeetftx3jgemhscsbw', conversation_id: 'conv_web', metadata: { call_duration_secs: 60, cost_fiat: 0.07 } } });
  assert.strictEqual(T.postCall(e.d, web, { 'elevenlabs-signature': sign(web, t) }).body.ignored, 'not_a_phone_call');
  const other = JSON.stringify({ data: { agent_id: 'agent_other999999', conversation_id: 'conv_o', metadata: { cost_fiat: 0.05, phone_call: { external_number: '+972504444444' } } } });
  assert.strictEqual(T.postCall({ ...e.d, now: e.d.now + 1 }, other, { 'elevenlabs-signature': sign(other, t) }).body.ignored, 'not_a_phone_call');
  assert.deepStrictEqual(Object.keys(e.st.v.calls), []); assert.strictEqual(e.st.v.usage.costMonthUsd, 0);
  const mine = JSON.stringify({ data: { agent_id: 'agent_phone12345', conversation_id: 'conv_p', metadata: { cost_fiat: 0.03, phone_call: { external_number: '+972504444444' } } } });
  assert.strictEqual(T.postCall(e.d, mine, { 'elevenlabs-signature': sign(mine, t) }).status, 200); assert.ok(e.st.v.calls.conv_p);
});

test('message notifications: by default only urgent messages or VIP callers push; "all" pushes every message', () => {
  const e = env(); configure(e);
  sipInit(e, STRANGER); T.takeMessage(e.d, { call_id: 'conv_1', name: 'x', subject: 'רגיל' }); assert.strictEqual(e.st.pushes.length, 0);
  const u = env(); configure(u); sipInit(u, STRANGER); T.takeMessage(u.d, { call_id: 'conv_1', name: 'x', subject: 'דחוף', urgency: 'high' });
  const v = env(); configure(v); sipInit(v, VIP); T.takeMessage(v.d, { call_id: 'conv_1', name: 'אמא', subject: 'שאלה' });
  const a = env(); configure(a); assert.strictEqual(T.setConfig(owner(a.d), { settings: { messageNotify: 'all' } }).status, 200); sipInit(a, STRANGER); T.takeMessage(a.d, { call_id: 'conv_1', name: 'x', subject: 'y' });
  assert.strictEqual(T.setConfig(owner(a.d), { settings: { messageNotify: 'loud' } }).status, 400);
  return new Promise((r) => setImmediate(r)).then(() => { assert.strictEqual(u.st.pushes.length, 1); assert.strictEqual(v.st.pushes.length, 1); assert.strictEqual(a.st.pushes.length, 1); assert.strictEqual(e.st.pushes.length, 0); });
});
