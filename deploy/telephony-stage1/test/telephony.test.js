'use strict';
// telephony.js with a MOCK provider and fake dependencies. No network, no real number, no real ElevenLabs/Twilio call, no cost.
const test = require('node:test'), assert = require('node:assert'), crypto = require('crypto');
const T = require('../telephony.js');
const GW = 'g'.repeat(40), TOOL = 't'.repeat(40), WH = 'whsec_' + 'w'.repeat(30), TW = 'twilio_auth_' + 'x'.repeat(20);
const OWNER = '+972501111111', MAYA = '+97233333333', VIP = '+972502222222', BAD = '+972509999999', STRANGER = '+972504444444';
const T0 = Date.UTC(2026, 11, 2, 9, 0, 0);
function env(over = {}) {
  const st = { v: null, pushes: [], logs: [] };
  const adapter = over.adapter || T.mockAdapter(over.adapterOpts || {});
  const d = {
    now: T0, headers: { 'x-tel-tool-token': TOOL },
    readGatewayToken: () => GW, readToolToken: () => TOOL, readWebhookSecret: () => WH, readTwilioAuth: () => TW,
    killed: () => false, outKilled: () => false, readState: () => (st.v ? JSON.parse(JSON.stringify(st.v)) : null), writeState: (s) => { st.v = JSON.parse(JSON.stringify(s)); },
    push: async (p) => { st.pushes.push(p); }, log: (e) => st.logs.push(e), adapter, ...over.d,
  };
  return { d, st, adapter };
}
const owner = (d) => ({ ...d, headers: { 'x-mcp-token': GW, origin: 'https://michael1986.com', host: 'michael1986.com' } });
function configure(e, settings = {}) {
  const r = T.setConfig(owner(e.d), { settings: { ownerNumber: OWNER, mayaNumber: MAYA, forwardingNumbers: [], ...settings }, contacts: [{ number: '050-2222222', name: 'אמא', kind: 'vip' }, { number: BAD, name: 'ספאם', kind: 'blocked' }] });
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));
}
const inbound = (e, from, id = 'CA1', extra = {}) => T.init(e.d, { call_sid: id, caller_id: from, called_number: MAYA, ...extra });
function signEL(raw, t, secret = WH) { return 't=' + t + ',v0=' + crypto.createHmac('sha256', secret).update(t + '.' + raw).digest('hex'); }
async function approveFlow(e, id = 'CA1') {
  await T.screen(e.d, { call_id: id, name: 'דני', reason: 'פגישה' });
  const dec = e.st.v.calls[id].decision;
  assert.strictEqual(T.decide(owner(e.d), { call_id: id, decision_id: dec.id, action: 'approve' }).status, 200);
  return T.checkDecision(e.d, { call_id: id });
}

test('numbers: Israeli formats normalise to E.164; junk is rejected', () => {
  assert.strictEqual(T.e164('050-123 4567'), '+972501234567'); assert.strictEqual(T.e164('972501234567'), '+972501234567');
  assert.strictEqual(T.e164('00972501234567'), '+972501234567'); assert.strictEqual(T.e164('+1 (555) 123-4567'), '+15551234567');
  for (const x of ['', 'abc', '123', '+12', null]) assert.strictEqual(T.e164(x), '');
});
test('service OFF by default switch: inbound gets service_off and nothing is stored or counted', () => {
  const e = env({ d: { killed: () => true } }); configure(e);
  const r = inbound(e, STRANGER); assert.strictEqual(r.body.dynamic_variables.caller_kind, 'service_off');
  assert.deepStrictEqual(Object.keys(e.st.v.calls), []); assert.strictEqual(e.st.v.usage.callsToday, 0);
  const e2 = env({ d: { killed: () => { throw new Error('fs'); } } }); assert.strictEqual(inbound(e2, STRANGER).body.dynamic_variables.caller_kind, 'service_off');
});
test('auth: agent tools need the tool token; owner routes need the gateway secret AND same origin; identity headers are not proof', async () => {
  const e = env(); configure(e);
  for (const h of [{}, { 'x-tel-tool-token': TOOL + 'x' }, { 'x-mcp-token': GW }]) {
    const d = { ...e.d, headers: h };
    for (const f of [() => T.init(d, {}), () => T.screen(d, {}), () => T.checkDecision(d, {}), () => T.takeMessage(d, {})]) assert.strictEqual((await f()).status, 401);
  }
  const bad = [{ 'x-mcp-token': GW, 'sec-fetch-site': 'cross-site' }, { 'x-mcp-token': GW, origin: 'https://evil.example', host: 'michael1986.com' }, { 'x-forwarded-email': 'me@x', origin: 'https://michael1986.com', host: 'michael1986.com' }];
  for (const h of bad) { const d = { ...e.d, headers: h }; for (const f of [T.decide, T.dialRequest, T.dialConfirm, T.overview, T.setConfig, T.remove]) assert.ok([401, 403].includes((await f(d, {})).status)); }
  for (const f of [T.decide, T.dialRequest, T.dialConfirm, T.setConfig, T.remove]) assert.strictEqual((await f({ ...e.d, headers: { 'x-mcp-token': GW } }, {})).status, 403, 'changes need Origin');
  const e2 = env({ d: { readGatewayToken: () => 'short' } }); assert.strictEqual(T.overview(owner(e2.d)).status, 401, 'fail closed on a weak secret');
});
test('inbound: VIP recognised by number in any format, unknown caller, blocked caller rejected and logged', async () => {
  const e = env(); configure(e);
  const v = inbound(e, '0502222222', 'CA-V'); assert.strictEqual(v.body.dynamic_variables.caller_kind, 'vip'); assert.strictEqual(v.body.dynamic_variables.caller_name, 'אמא');
  e.d.now += 700000; await T.sweep(e.d);
  const b = inbound(e, BAD, 'CA-B'); assert.strictEqual(b.body.dynamic_variables.caller_kind, 'blocked'); assert.strictEqual(e.st.v.calls['CA-B'].state, 'rejected');
  const u = inbound(e, STRANGER, 'CA-U'); assert.strictEqual(u.body.dynamic_variables.caller_kind, 'unknown');
});
test('screening: one push per call (duplicates do not re-notify), with name, number and reason; no secret in the push', async () => {
  const e = env(); configure(e); inbound(e, STRANGER);
  const r = await T.screen(e.d, { call_id: 'CA1', name: 'דני', reason: 'הצעת עבודה', urgency: 'high' });
  assert.strictEqual(r.body.status, 'pending'); await T.screen(e.d, { call_id: 'CA1', name: 'דני', reason: 'הצעת עבודה' });
  assert.strictEqual(e.st.pushes.length, 1); const p = e.st.pushes[0];
  assert.ok(p.title.includes('דני') && p.body.includes(STRANGER) && p.body.includes('הצעת עבודה'));
  assert.ok(!JSON.stringify(e.st.pushes).includes(TOOL) && !JSON.stringify(e.st.pushes).includes(GW));
});
test('approve: the SERVER transfers exactly once through the provider to the owner number; parallel polls cannot double-transfer', async () => {
  const e = env(); configure(e); inbound(e, STRANGER);
  await T.screen(e.d, { call_id: 'CA1', name: 'דני', reason: 'x' });
  T.decide(owner(e.d), { call_id: 'CA1', decision_id: e.st.v.calls.CA1.decision.id, action: 'approve' });
  const rs = await Promise.all([T.checkDecision(e.d, { call_id: 'CA1' }), T.checkDecision(e.d, { call_id: 'CA1' }), T.checkDecision(e.d, { call_id: 'CA1' })]);
  assert.ok(rs.every((r) => r.body.status === 'transferring'), JSON.stringify(rs.map((r) => r.body)));
  const tr = e.adapter.calls.filter((c) => c[0] === 'transfer'); assert.strictEqual(tr.length, 1); assert.strictEqual(tr[0][1].to, OWNER);
  assert.strictEqual(e.st.v.calls.CA1.state, 'transferred');
});
test('no approval = no transfer: pending, declined, "leave a message" and an expired request never reach the provider', async () => {
  for (const action of [null, 'decline', 'message', 'expire']) {
    const e = env(); configure(e); inbound(e, STRANGER); await T.screen(e.d, { call_id: 'CA1', name: 'x', reason: 'y' });
    const dec = e.st.v.calls.CA1.decision;
    if (action === 'expire') { e.d.now += 121000; assert.strictEqual(T.decide(owner(e.d), { call_id: 'CA1', decision_id: dec.id, action: 'approve' }).status, 410); }
    else if (action) T.decide(owner(e.d), { call_id: 'CA1', decision_id: dec.id, action });
    const r = await T.checkDecision(e.d, { call_id: 'CA1' });
    assert.strictEqual(r.body.status, action ? 'take_message' : 'pending', String(action));
    assert.strictEqual(e.adapter.calls.filter((c) => c[0] === 'transfer').length, 0, String(action));
  }
});
test('decisions are single use and bound to the request id', async () => {
  const e = env(); configure(e); inbound(e, STRANGER); await T.screen(e.d, { call_id: 'CA1', name: 'x', reason: 'y' });
  const id = e.st.v.calls.CA1.decision.id;
  assert.strictEqual(T.decide(owner(e.d), { call_id: 'CA1', decision_id: 'other', action: 'approve' }).status, 409);
  assert.strictEqual(T.decide(owner(e.d), { call_id: 'CA1', decision_id: id, action: 'decline' }).status, 200);
  assert.strictEqual(T.decide(owner(e.d), { call_id: 'CA1', decision_id: id, action: 'approve' }).body.error, 'already_decided');
  assert.strictEqual(T.decide(owner(e.d), { call_id: 'CA1', decision_id: id, action: 'dance' }).status, 409);
});
test('loops: caller is the owner or Maya, forwarded from the owner line, owner number equal to Maya, a second transfer, a recent transfer', async () => {
  const cases = [
    ['owner calls', (e) => inbound(e, OWNER), 'loop_caller_is_owner_or_maya'],
    ['forwarded from owner (Partner no-answer)', (e) => inbound(e, STRANGER, 'CA1', { forwarded_from: '050-1111111' }), 'loop_forwarded_from_owner'],
    ['forwarded from a listed forwarding line', (e) => { T.setConfig(owner(e.d), { settings: { forwardingNumbers: ['052-7777777'] } }); inbound(e, STRANGER, 'CA1', { forwarded_from: '0527777777' }); }, 'loop_forwarded_from_owner'],
  ];
  for (const [name, arrange, why] of cases) {
    const e = env(); configure(e); arrange(e);
    const r = await approveFlow(e); assert.strictEqual(r.body.status, 'take_message', name); assert.strictEqual(e.st.v.calls.CA1.transferBlocked, why, name);
    assert.strictEqual(e.adapter.calls.length, 0, name);
  }
  const e = env(); configure(e); assert.strictEqual(T.setConfig(owner(e.d), { settings: { ownerNumber: MAYA } }).body.error, 'loop_owner_is_maya');
  const r = env(); configure(r); inbound(r, STRANGER, 'CA1'); assert.strictEqual((await approveFlow(r, 'CA1')).body.status, 'transferring');
  r.d.now += 30000; T.postCall; r.st.v.calls.CA1.state = 'ended';
  inbound(r, '+972505555555', 'CA2'); const r2 = await approveFlow(r, 'CA2');
  assert.strictEqual(r2.body.status, 'take_message'); assert.strictEqual(r.st.v.calls.CA2.transferBlocked, 'loop_recent_transfer');
});
test('provider without server-side transfer (SIP) = message only, even after approval; provider failure = message', async () => {
  const s = env({ adapter: T.sipAdapter() }); configure(s); inbound(s, STRANGER);
  const r = await approveFlow(s); assert.strictEqual(r.body.status, 'take_message'); assert.strictEqual(s.st.v.calls.CA1.transferBlocked, 'provider_cannot_transfer');
  const f = env({ adapterOpts: { failTransfer: true } }); configure(f); inbound(f, STRANGER);
  const rf = await approveFlow(f); assert.strictEqual(rf.body.status, 'take_message'); assert.strictEqual(f.st.v.calls.CA1.transferBlocked, 'provider_error');
  assert.strictEqual(f.st.v.calls.CA1.transfers, 1, 'a failed attempt still counts: no retry loop');
  const n = env(); configure(n, { ownerNumber: '' }); inbound(n, STRANGER); assert.strictEqual((await approveFlow(n)).body.status, 'take_message');
});
test('messages: stored once per call, owner notified (urgent), callback normalised, call ended or abandoned still keeps the message', async () => {
  const e = env(); configure(e); inbound(e, STRANGER);
  assert.strictEqual(T.takeMessage(e.d, { call_id: 'CA1', name: 'דני', callback: '050-4444444', subject: 'חוזה', text: 'תחזור אליי', urgency: 'high' }).status, 200);
  assert.strictEqual(T.takeMessage(e.d, { call_id: 'CA1', name: 'דני' }).body.duplicate, true);
  await new Promise((r) => setTimeout(r, 5));
  assert.strictEqual(e.st.v.messages.length, 1); assert.strictEqual(e.st.v.messages[0].callback, STRANGER); assert.ok(e.st.pushes.some((p) => p.title.includes('הודעה')));
  assert.strictEqual(T.takeMessage(e.d, { call_id: 'nope' }).status, 404);
});
test('limits: one concurrent call, calls per day, monthly budget; overrun calls are hung up by the sweeper and free the slot', async () => {
  const e = env(); configure(e);
  inbound(e, STRANGER, 'A'); assert.strictEqual(inbound(e, '+972506666666', 'B').body.dynamic_variables.caller_kind, 'service_busy');
  e.d.now += 601000; await T.sweep(e.d);
  assert.strictEqual(e.st.v.calls.A.state, 'ended'); assert.ok(e.adapter.calls.some((c) => c[0] === 'hangup'));
  assert.strictEqual(inbound(e, '+972506666666', 'B').body.dynamic_variables.caller_kind, 'unknown');
  const d2 = env(); configure(d2); d2.st.v.usage.callsToday = 20; d2.st.v.usage.day = '2026-12-02';
  assert.strictEqual(inbound(d2, STRANGER).body.dynamic_variables.refuse_reason, 'daily_limit');
  const b = env(); configure(b); b.st.v.usage.costMonthUsd = 20; b.st.v.usage.month = '2026-12';
  assert.strictEqual(inbound(b, STRANGER).body.dynamic_variables.refuse_reason, 'budget');
});
test('duplicate init webhook for the same call returns the same answer and counts once', () => {
  const e = env(); configure(e); inbound(e, STRANGER); inbound(e, STRANGER);
  assert.strictEqual(e.st.v.usage.callsToday, 1); assert.strictEqual(Object.keys(e.st.v.calls).length, 1);
});
test('outbound: two-step approval bound to the exact number, 2 minutes, single use; double confirm dials once', async () => {
  const e = env(); configure(e); const o = owner(e.d);
  const rq = T.dialRequest(o, { to: '050-4444444', purpose: 'קביעת תור' }); assert.strictEqual(rq.status, 200);
  const id = rq.body.approval_id;
  assert.strictEqual((await T.dialConfirm(o, { approval_id: id, to: '0505555555' })).body.error, 'number_mismatch');
  const both = await Promise.all([T.dialConfirm(o, { approval_id: id, to: '050-4444444' }), T.dialConfirm(o, { approval_id: id, to: '050-4444444' })]);
  assert.deepStrictEqual(both.map((r) => r.status).sort(), [200, 409]);
  assert.strictEqual(e.adapter.calls.filter((c) => c[0] === 'dial').length, 1); assert.strictEqual(e.adapter.calls[0][1].to, STRANGER);
  const lr = T.dialRequest(o, { to: STRANGER }); assert.strictEqual(lr.status, 200, JSON.stringify(lr.body)); const late = lr.body.approval_id; e.d.now += 121000;
  assert.strictEqual((await T.dialConfirm(owner(e.d), { approval_id: late, to: STRANGER })).status, 410);
  assert.strictEqual((await T.dialConfirm(o, { approval_id: 'forged', to: STRANGER })).status, 404);
});
test('outbound refusals: off, blocked number, Maya\'s own number, daily dial limit, provider failure consumes the approval', async () => {
  const off = env({ d: { killed: () => true } }); configure(off); assert.strictEqual(T.dialRequest(owner(off.d), { to: STRANGER }).status, 503);
  const e = env(); configure(e); const o = owner(e.d);
  assert.strictEqual(T.dialRequest(o, { to: BAD }).body.error, 'blocked_number');
  assert.strictEqual(T.dialRequest(o, { to: '03-3333333' }).body.error, 'loop_dial_self');
  assert.strictEqual(T.dialRequest(o, { to: 'abc' }).body.error, 'number');
  e.st.v.usage.dialsToday = 5; e.st.v.usage.day = '2026-12-02'; assert.strictEqual(T.dialRequest(o, { to: STRANGER }).body.error, 'dial_limit');
  const f = env({ adapterOpts: { failDial: true } }); configure(f); const fo = owner(f.d);
  const id = T.dialRequest(fo, { to: STRANGER }).body.approval_id;
  assert.strictEqual((await T.dialConfirm(fo, { approval_id: id, to: STRANGER })).status, 502);
  assert.strictEqual((await T.dialConfirm(fo, { approval_id: id, to: STRANGER })).body.error, 'used', 'no automatic redial');
});
test('ElevenLabs post-call webhook: valid HMAC stores summary/duration/cost; bad, stale, missing secret and replay are refused', () => {
  const e = env(); configure(e); inbound(e, STRANGER);
  const raw = JSON.stringify({ type: 'post_call_transcription', data: { conversation_id: 'conv_1', metadata: { call_duration_secs: 42, cost_fiat: 0.07, phone_call: { call_sid: 'CA1', external_number: STRANGER } }, analysis: { transcript_summary: 'שאל על פגישה' }, transcript: [{ role: 'agent', message: 'שלום' }, { role: 'user', message: 'היי' }] } });
  const t = Math.floor(e.d.now / 1000);
  assert.strictEqual(T.postCall(e.d, raw, { 'elevenlabs-signature': signEL(raw, t, 'whsec_other_secret_123456') }).body.error, 'bad_signature');
  assert.strictEqual(T.postCall(e.d, raw, { 'elevenlabs-signature': signEL(raw, t - 400) }).body.error, 'stale');
  assert.strictEqual(T.postCall(e.d, raw, { 'elevenlabs-signature': 'garbage' }).body.error, 'malformed');
  assert.strictEqual(T.postCall(e.d, raw.replace('42', '4200'), { 'elevenlabs-signature': signEL(raw, t) }).body.error, 'bad_signature', 'tampered body');
  const ok = T.postCall(e.d, raw, { 'elevenlabs-signature': signEL(raw, t) }); assert.strictEqual(ok.status, 200);
  const c = e.st.v.calls.CA1; assert.strictEqual(c.state, 'ended'); assert.strictEqual(c.durationSec, 42); assert.strictEqual(c.costUsd, 0.07); assert.strictEqual(c.summary, 'שאל על פגישה'); assert.strictEqual(c.transcript.length, 2);
  assert.strictEqual(T.postCall(e.d, raw, { 'elevenlabs-signature': signEL(raw, t) }).body.duplicate, true, 'replay');
  assert.ok(Math.abs(e.st.v.usage.costMonthUsd - 0.07) < 1e-9, 'cost counted once');
  const n = env({ d: { readWebhookSecret: () => '' } }); assert.strictEqual(T.postCall(n.d, raw, { 'elevenlabs-signature': signEL(raw, t) }).body.error, 'no_secret');
});
test('an approved transfer never fires after the call already ended (caller hung up while waiting)', async () => {
  const e = env(); configure(e); inbound(e, STRANGER); await T.screen(e.d, { call_id: 'CA1', name: 'x', reason: 'y' });
  T.decide(owner(e.d), { call_id: 'CA1', decision_id: e.st.v.calls.CA1.decision.id, action: 'approve' });
  const raw = JSON.stringify({ data: { metadata: { phone_call: { call_sid: 'CA1' } } } }); const t = Math.floor(e.d.now / 1000);
  T.postCall(e.d, raw, { 'elevenlabs-signature': signEL(raw, t) });
  await T.checkDecision(e.d, { call_id: 'CA1' }); assert.strictEqual(e.adapter.calls.length, 0);
});
test('Twilio status webhook: signature verified, events de-duplicated, call ended', () => {
  const e = env(); configure(e); inbound(e, STRANGER);
  const url = 'https://michael1986.com/api/tel/twilio/status', p = { CallSid: 'CA1', CallStatus: 'completed', CallDuration: '33', SequenceNumber: '3' };
  assert.strictEqual(T.twilioStatus(e.d, url, p, { 'x-twilio-signature': 'nope' }).status, 401);
  assert.strictEqual(T.twilioStatus(e.d, url + '?x=1', p, { 'x-twilio-signature': T.twilioSignature(TW, url, p) }).status, 401, 'URL is part of the signature');
  const sig = T.twilioSignature(TW, url, p);
  assert.strictEqual(T.twilioStatus(e.d, url, p, { 'x-twilio-signature': sig }).status, 200);
  assert.strictEqual(T.twilioStatus(e.d, url, p, { 'x-twilio-signature': sig }).body.duplicate, true);
  assert.strictEqual(e.st.v.calls.CA1.state, 'ended'); assert.strictEqual(e.st.v.calls.CA1.durationSec, 33);
});
test('retention: transcripts, summaries and messages older than 30 days are deleted automatically; manual delete works; active call cannot be deleted', async () => {
  const e = env(); configure(e); inbound(e, STRANGER); T.takeMessage(e.d, { call_id: 'CA1', name: 'x' });
  assert.strictEqual(T.remove(owner(e.d), { kind: 'call', id: 'CA1' }).status, 200, 'message_taken is deletable');
  inbound(e, '+972506666666', 'CA2'); assert.strictEqual(T.remove(owner(e.d), { kind: 'call', id: 'CA2' }).body.error, 'active');
  e.d.now += 31 * 86400000; await T.sweep(e.d);
  assert.deepStrictEqual(Object.keys(e.st.v.calls), []); assert.strictEqual(e.st.v.messages.length, 0);
  const f = env(); configure(f); inbound(f, STRANGER); T.takeMessage(f.d, { call_id: 'CA1' }); f.st.v.calls.CA1.state = 'ended';
  assert.strictEqual(T.remove(owner(f.d), { kind: 'all_history' }).status, 200); assert.strictEqual(f.st.v.messages.length, 0);
});
test('admin: overview shows calls, pending decision, messages, limits, provider capabilities; config validates numbers and contact kinds', async () => {
  const e = env(); configure(e); inbound(e, '0502222222'); await T.screen(e.d, { call_id: 'CA1', reason: 'שלום' });
  const o = T.overview(owner(e.d)).body;
  assert.strictEqual(o.enabled, true); assert.strictEqual(o.provider, 'mock'); assert.strictEqual(o.calls[0].kind, 'vip'); assert.ok(o.calls[0].decision);
  assert.strictEqual(o.limits.maxConcurrent, 1); assert.strictEqual(o.contacts.length, 2);
  assert.strictEqual(T.setConfig(owner(e.d), { contacts: [{ number: 'xx', kind: 'vip' }] }).status, 400);
  assert.strictEqual(T.setConfig(owner(e.d), { contacts: [{ number: STRANGER, kind: 'god' }] }).status, 400);
  assert.strictEqual(T.setConfig(owner(e.d), { settings: { ownerNumber: 'nope' } }).status, 400);
});
test('Twilio adapter: server transfer is OFF unless verified; when verified it redirects the live call to <Dial> the owner, hangup completes it, credentials never in the TwiML', async () => {
  const sent = []; const fetch = async (url, init) => { sent.push({ url, init }); return { ok: true }; };
  assert.strictEqual(T.twilioAdapter({ accountSid: 'AC123', authToken: 'x', fetch }).capabilities().serverTransfer, false, 'unverified by default');
  const a = T.twilioAdapter({ accountSid: 'AC123', authToken: 'secret_token_value', fetch, callerId: MAYA, transferVerified: true });
  assert.strictEqual(a.capabilities().serverTransfer, true); assert.strictEqual(a.capabilities().serverHangup, true);
  await a.transfer({ providerCallId: 'CA1', to: OWNER }); await a.hangup({ callId: 'CA1' });
  assert.ok(sent[0].url.endsWith('/Accounts/AC123/Calls/CA1.json')); const body = new URLSearchParams(sent[0].init.body);
  assert.strictEqual(body.get('Twiml'), '<Response><Dial callerId="' + MAYA + '" timeout="25">' + OWNER + '</Dial></Response>');
  assert.strictEqual(new URLSearchParams(sent[1].init.body).get('Status'), 'completed');
  assert.ok(!sent[0].init.body.includes('secret_token_value'));
  assert.strictEqual((await T.sipAdapter().transfer({})).ok, false); assert.strictEqual(T.sipAdapter().capabilities().serverTransfer, false);
});
test('switch: owner only; OFF always allowed; ON refused until owner and Maya numbers are set', () => {
  const e = env(); let sw = null; e.d.setSwitch = (on) => { sw = on; };
  assert.strictEqual(T.setSwitch({ ...e.d, headers: {} }, { on: false }).status, 401);
  assert.strictEqual(T.setSwitch(owner(e.d), { on: true }).body.error, 'not_configured'); assert.strictEqual(sw, null);
  assert.strictEqual(T.setSwitch(owner(e.d), { on: false }).status, 200); assert.strictEqual(sw, false);
  configure(e); assert.strictEqual(T.setSwitch(owner(e.d), { on: true }).status, 200); assert.strictEqual(sw, true);
  assert.strictEqual(T.setSwitch(owner(e.d), { on: 'yes' }).body.enabled, false, 'anything but true = off');
});
test('server.js wiring (when present): one constants block, one route block before the voice routes, service off unless tel-on, no secret in routes', () => {
  const fs = require('fs'), path = require('path'); const p = path.join(__dirname, '..', 'server.js'); if (!fs.existsSync(p)) return;
  const s = fs.readFileSync(p, 'utf8'), count = (x) => s.split(x).length - 1;
  assert.strictEqual(count('// telephony v1\n'), 1); assert.strictEqual(count('// telephony v1 route'), 1);
  assert.ok(s.includes('killed: () => !fs.existsSync(TEL_ON_FILE)'));
  for (const r of ['/api/tel/el/init', '/api/tel/tool/screen', '/api/tel/tool/decision', '/api/tel/tool/message', '/api/tel/el/post', '/api/tel/twilio/status', '/api/tel/overview', '/api/tel/config', '/api/tel/decide', '/api/tel/dial/request', '/api/tel/dial/confirm', '/api/tel/switch', '/api/tel/delete']) assert.strictEqual(count('"' + r + '"'), 1, r);
  const a = s.indexOf('// telephony v1 route'), b = s.indexOf('// voice v2 route', a);
  assert.ok(a > 0 && b > a, 'route block sits right before the voice routes (the voice block keeps its place next to the push routes)'); assert.ok(!/xi-api-key|auth\.token|tool\.token/.test(s.slice(a, b)), 'no secret handling in the route block');
  assert.ok(s.indexOf('// telephony v1\n') < s.indexOf('function ttsClean('), 'constants before ttsClean');
});

// ---------- edge cases (stage 1b) ----------
test('edge: caller hung up before the owner approved: the decision is refused and nothing is transferred', async () => {
  const e = env(); configure(e); inbound(e, STRANGER); await T.screen(e.d, { call_id: 'CA1', name: 'x', reason: 'y' });
  const dec = e.st.v.calls.CA1.decision.id;
  const raw = JSON.stringify({ data: { metadata: { phone_call: { call_sid: 'CA1' } } } }); const t = Math.floor(e.d.now / 1000);
  T.postCall(e.d, raw, { 'elevenlabs-signature': signEL(raw, t) });
  assert.strictEqual(T.decide(owner(e.d), { call_id: 'CA1', decision_id: dec, action: 'approve' }).body.error, 'call_ended');
  await T.checkDecision(e.d, { call_id: 'CA1' }); assert.strictEqual(e.adapter.calls.length, 0);
});
test('edge: owner approves after the wait expired: 410, Maya keeps taking the message, no transfer', async () => {
  const e = env(); configure(e); inbound(e, STRANGER); await T.screen(e.d, { call_id: 'CA1', name: 'x', reason: 'y' });
  e.d.now += LIMITS_TTL() + 1000;
  assert.strictEqual(T.decide(owner(e.d), { call_id: 'CA1', decision_id: e.st.v.calls.CA1.decision.id, action: 'approve' }).status, 410);
  assert.strictEqual((await T.checkDecision(e.d, { call_id: 'CA1' })).body.status, 'take_message'); assert.strictEqual(e.adapter.calls.length, 0);
});
function LIMITS_TTL() { return T.LIMITS.decisionTtlMs; }
test('edge: duplicate notifications: repeated screening, parallel screening and a duplicate init send ONE push', async () => {
  const e = env(); configure(e); inbound(e, STRANGER); inbound(e, STRANGER);
  await Promise.all([T.screen(e.d, { call_id: 'CA1', name: 'x', reason: 'y' }), T.screen(e.d, { call_id: 'CA1', name: 'x', reason: 'y' })]);
  await T.screen(e.d, { call_id: 'CA1', name: 'x', reason: 'y' });
  assert.strictEqual(e.st.pushes.filter((p) => p.tag === 'tel-CA1').length, 1);
});
test('edge: provider unavailable (throws): transfer -> message, dial -> 502 and approval consumed, hang-up -> call stays active, retried, owner alerted once', async () => {
  const t = env({ adapterOpts: { transferThrows: true } }); configure(t); inbound(t, STRANGER);
  assert.strictEqual((await approveFlow(t)).body.status, 'take_message'); assert.strictEqual(t.st.v.calls.CA1.transferBlocked, 'provider_error');
  const d = env({ adapterOpts: { dialThrows: true } }); configure(d); const o = owner(d.d); const id = T.dialRequest(o, { to: STRANGER }).body.approval_id;
  assert.strictEqual((await T.dialConfirm(o, { approval_id: id, to: STRANGER })).status, 502); assert.strictEqual((await T.dialConfirm(o, { approval_id: id, to: STRANGER })).body.error, 'used');
  const h = env({ adapterOpts: { hangupThrows: true } }); configure(h); inbound(h, STRANGER);
  h.d.now += 601000; await T.sweep(h.d); h.d.now += 60000; await T.sweep(h.d);
  assert.strictEqual(h.st.v.calls.CA1.state, 'overrun', 'never marked ended while the provider did not confirm');
  assert.strictEqual(h.adapter.calls.filter((c) => c[0] === 'hangup').length, 2, 'retried every sweep');
  assert.strictEqual(h.st.pushes.filter((p) => p.tag === 'tel-overrun-CA1').length, 1, 'alert once');
  assert.strictEqual(inbound(h, '+972506666666', 'CA2').body.dynamic_variables.caller_kind, 'service_busy', 'slot not freed');
});
test('edge: call longer than the limit (5 minutes): the PROVIDER is asked to hang up and only its confirmation ends the call', async () => {
  const e = env(); configure(e); inbound(e, STRANGER);
  e.d.now += T.LIMITS.maxCallSec * 1000 - 1000; await T.sweep(e.d); assert.strictEqual(e.adapter.calls.length, 0, 'not before the limit');
  e.d.now += 2000; await T.sweep(e.d);
  assert.deepStrictEqual(e.adapter.calls.map((c) => c[0]), ['hangup']); assert.strictEqual(e.st.v.calls.CA1.state, 'ended'); assert.strictEqual(e.st.v.calls.CA1.endReason, 'max_duration');
  const f = env({ adapterOpts: { failHangup: true } }); configure(f); inbound(f, STRANGER); f.d.now += T.LIMITS.maxCallSec * 1000 + 1000; await T.sweep(f.d);
  assert.strictEqual(f.st.v.calls.CA1.state, 'overrun');
});
test('edge: provider without server hang-up relies on the agent limit; the slot frees only after limit + grace', async () => {
  const e = env({ adapter: T.sipAdapter() }); configure(e); inbound(e, STRANGER);
  e.d.now += T.LIMITS.maxCallSec * 1000 + 1000; await T.sweep(e.d); assert.notStrictEqual(e.st.v.calls.CA1.state, 'ended');
  e.d.now += 90000; await T.sweep(e.d); assert.strictEqual(e.st.v.calls.CA1.state, 'ended'); assert.strictEqual(e.st.v.calls.CA1.endReason, 'agent_limit');
});
test('edge: forged and repeated webhooks: wrong secret, tampered body, old timestamp, future timestamp, replay, Twilio forged and replayed', () => {
  const e = env(); configure(e); inbound(e, STRANGER);
  const raw = JSON.stringify({ data: { metadata: { call_duration_secs: 5, cost_fiat: 0.01, phone_call: { call_sid: 'CA1' } } } }); const t = Math.floor(e.d.now / 1000);
  for (const [h, why] of [[signEL(raw, t, 'whsec_forged_secret_1234567'), 'bad_signature'], [signEL(raw, t + 400), 'stale'], [signEL(raw, t - 301), 'stale'], ['', 'malformed']]) assert.strictEqual(T.postCall(e.d, raw, { 'elevenlabs-signature': h }).body.error, why);
  assert.strictEqual(T.postCall(e.d, raw + ' ', { 'elevenlabs-signature': signEL(raw, t) }).body.error, 'bad_signature');
  const good = signEL(raw, t); T.postCall(e.d, raw, { 'elevenlabs-signature': good });
  for (let i = 0; i < 3; i++) assert.strictEqual(T.postCall(e.d, raw, { 'elevenlabs-signature': good }).body.duplicate, true);
  assert.ok(Math.abs(e.st.v.usage.costMonthUsd - 0.01) < 1e-9, 'counted once');
  const url = 'https://michael1986.com/api/tel/twilio/status', p = { CallSid: 'CA1', CallStatus: 'completed', SequenceNumber: '1' };
  assert.strictEqual(T.twilioStatus(e.d, url, p, { 'x-twilio-signature': T.twilioSignature('wrong_auth_token_123456', url, p) }).status, 401);
  const n = env({ d: { readTwilioAuth: () => '' } }); assert.strictEqual(T.twilioStatus(n.d, url, p, { 'x-twilio-signature': 'x' }).body.error, 'no_secret');
});

test('owner GET overview: same-origin browser GET without Origin is accepted; cross-site or wrong Origin refused; changes still need Origin', () => {
  const e = env(); const tok = { 'x-mcp-token': GW, host: 'michael1986.com' };
  assert.strictEqual(T.overview({ ...e.d, headers: { ...tok, 'sec-fetch-site': 'same-origin' } }).status, 200);
  assert.strictEqual(T.overview({ ...e.d, headers: { ...tok } }).status, 200, 'non-browser client with the secret');
  assert.strictEqual(T.overview({ ...e.d, headers: { ...tok, 'sec-fetch-site': 'cross-site' } }).status, 403);
  assert.strictEqual(T.overview({ ...e.d, headers: { ...tok, 'sec-fetch-site': 'same-site' } }).status, 403);
  assert.strictEqual(T.overview({ ...e.d, headers: { ...tok, origin: 'https://evil.example' } }).status, 403);
  assert.strictEqual(T.overview({ ...e.d, headers: { 'sec-fetch-site': 'same-origin', host: 'michael1986.com' } }).status, 401);
  assert.strictEqual(T.setSwitch({ ...e.d, headers: { ...tok, 'sec-fetch-site': 'same-origin' } }, { on: false }).status, 403, 'POST without Origin refused');
  assert.strictEqual(T.decide({ ...e.d, headers: { ...tok } }, {}).status, 403);
});
