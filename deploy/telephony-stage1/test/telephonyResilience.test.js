'use strict';
// Simulated SIP calls end to end, duplicates, late post-call reports, communication failures and critical alerts.
// No network, no provider, no ElevenLabs call, no cost.
const test = require('node:test'), assert = require('node:assert'), crypto = require('crypto');
const T = require('../telephony.js');
const GW = 'g'.repeat(40), TOOL = 't'.repeat(40), WH = 'whsec_' + 'w'.repeat(30);
const MAYA = '+97233000001', AGENT = 'agent_8001m92cek3sea5shenwnwmmemcn';
const T0 = Date.UTC(2026, 11, 7, 9, 0, 0);
function env() {
  T._resetHealthMemory();
  const st = { v: null, pushes: [], failWrite: 0, failPush: false };
  const d = {
    now: T0, headers: { 'x-tel-tool-token': TOOL }, readGatewayToken: () => GW, readToolToken: () => TOOL, readWebhookSecret: () => WH, readTwilioAuth: () => '',
    killed: () => false, readState: () => (st.v ? JSON.parse(JSON.stringify(st.v)) : null),
    writeState: (s) => { if (st.failWrite > 0) { st.failWrite -= 1; throw new Error('EIO'); } st.v = JSON.parse(JSON.stringify(s)); },
    push: async (p) => { if (st.failPush) throw new Error('push down'); st.pushes.push(p); }, log: () => {}, adapter: T.sipAdapter(),
  };
  const owner = { ...d, headers: { 'x-mcp-token': GW, origin: 'https://michael1986.com', host: 'michael1986.com' } };
  assert.strictEqual(T.setConfig(owner, { settings: { mayaNumber: MAYA, phoneAgentId: AGENT } }).status, 200);
  return { d, st, owner };
}
const tick = () => new Promise((r) => setImmediate(r));
const at = (e, ms) => ({ ...e.d, now: T0 + ms });
const sign = (raw, t) => 't=' + t + ',v0=' + crypto.createHmac('sha256', WH).update(t + '.' + raw).digest('hex');
const init = (e, n, ms = 0) => T.init(at(e, ms), { caller_id: '+97250444440' + n, called_number: MAYA, agent_id: AGENT, call_sid: 'sip-' + n, conversation_id: 'conv_' + n });
const postRaw = (n, { fields = {}, summary = '', cost = 0.05 } = {}) => JSON.stringify({ type: 'post_call_transcription', data: { agent_id: AGENT, conversation_id: 'conv_' + n, transcript: [{ role: 'agent', message: 'שלום' }, { role: 'user', message: 'הודעה' }], analysis: { transcript_summary: summary, data_collection_results: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, { value: v }])) }, metadata: { call_duration_secs: 60, cost_fiat: cost, phone_call: { call_sid: 'sip-' + n, external_number: '+97250444440' + n } } } });
const post = (e, raw, ms) => T.postCall(at(e, ms), raw, { 'elevenlabs-signature': sign(raw, Math.floor((T0 + ms) / 1000)) });

test('simulated day: 3 sequential calls (tool message / recovered / caller hung up silent) -> 2 messages, costs summed once each', () => {
  const e = env();
  init(e, 1, 0); T.takeMessage(at(e, 30000), { call_id: 'sip-1', name: 'א', subject: 'ש1' }); post(e, postRaw(1), 70000);
  init(e, 2, 600000); post(e, postRaw(2, { fields: { subject: 'ש2', caller_name: 'ב' } }), 670000);
  init(e, 3, 1200000); post(e, JSON.stringify({ data: { agent_id: AGENT, conversation_id: 'conv_3', transcript: [{ role: 'agent', message: 'שלום' }], metadata: { cost_fiat: 0.01, phone_call: { call_sid: 'sip-3' } } } }), 1210000);
  assert.deepStrictEqual(e.st.v.messages.map((m) => [m.subject, m.source]), [['ש1', 'tool'], ['ש2', 'post_call']]);
  assert.ok(Math.abs(e.st.v.usage.costMonthUsd - 0.11) < 1e-9); assert.strictEqual(e.st.v.usage.callsToday, 3);
  assert.ok(Object.values(e.st.v.calls).every((c) => c.state === 'ended'));
});

test('duplicates: tool called 3 times (ElevenLabs retry) and post-call delivered 3 times -> one message, cost once', () => {
  const e = env(); init(e, 1);
  for (let i = 0; i < 3; i++) T.takeMessage(at(e, 1000 + i), { call_id: 'sip-1', name: 'x', subject: 'y' });
  const raw = postRaw(1, { cost: 0.07 }); for (let i = 0; i < 3; i++) post(e, raw, 60000);
  assert.strictEqual(e.st.v.messages.length, 1); assert.ok(Math.abs(e.st.v.usage.costMonthUsd - 0.07) < 1e-9);
});

test('late report: call already closed by the sweeper (post_call_missing) -> report arriving 20 min later still records cost and recovers the message once', async () => {
  const e = env(); init(e, 1);
  await T.sweep(at(e, (T.LIMITS.maxCallSec + 130) * 1000));
  assert.strictEqual(e.st.v.calls['sip-1'].state, 'ended'); assert.strictEqual(e.st.v.health.events.post_call_missing.count, 1);
  post(e, postRaw(1, { fields: { subject: 'מאוחר' }, cost: 0.09 }), 20 * 60000 + (T.LIMITS.maxCallSec + 130) * 1000);
  assert.strictEqual(e.st.v.messages.length, 1); assert.strictEqual(e.st.v.messages[0].subject, 'מאוחר');
  assert.ok(Math.abs(e.st.v.usage.costMonthUsd - 0.09) < 1e-9); assert.ok(e.st.v.health.lastOk.post);
});

test('communication failure: disk write fails on the first delivery -> 500-style error, retry is processed exactly once (no lost or double message)', () => {
  const e = env(); init(e, 1);
  const raw = postRaw(1, { fields: { subject: 'נושא' }, cost: 0.04 }); // same body re-signed per delivery, like a real retry
  e.st.failWrite = 1; assert.throws(() => post(e, raw, 60000), /EIO/);
  assert.strictEqual(e.st.v.messages.length, 0, 'nothing half-written');
  assert.strictEqual(post(e, raw, 61000).status, 200);
  assert.strictEqual(post(e, raw, 62000).body.duplicate, true);
  assert.strictEqual(e.st.v.messages.length, 1); assert.ok(Math.abs(e.st.v.usage.costMonthUsd - 0.04) < 1e-9);
});

test('communication failure: push service down -> message still stored, no crash; tool write failure -> retry stores one message', async () => {
  const e = env(); init(e, 1); e.st.failPush = true;
  assert.strictEqual(T.takeMessage(e.d, { call_id: 'sip-1', name: 'x', subject: 'y', urgency: 'high' }).status, 200);
  await tick(); assert.strictEqual(e.st.v.messages.length, 1);
  const f = env(); init(f, 1); f.st.failWrite = 1;
  assert.throws(() => T.takeMessage(f.d, { call_id: 'sip-1', name: 'x' }), /EIO/);
  assert.strictEqual(T.takeMessage(f.d, { call_id: 'sip-1', name: 'x' }).status, 200); assert.strictEqual(f.st.v.messages.length, 1);
});

test('communication failure: init webhook replayed after a timeout -> same answer, the call is counted once', () => {
  const e = env();
  const a = init(e, 1, 0), b = init(e, 1, 4000);
  assert.deepStrictEqual(a.body, b.body); assert.strictEqual(e.st.v.usage.callsToday, 1);
});

test('critical alerts are never lost to throttling: each lost message after 1h alerts again even past the daily cap, with the suppressed count', async () => {
  const e = env();
  e.st.v.health.alertDay = new Date(T0).toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' }); e.st.v.health.alertsToday = 99; // daily cap long exceeded
  const lose = (n, ms) => { init(e, n, ms); post(e, postRaw(n, { fields: {}, summary: '' }), ms + 60000); };
  lose(1, 0); lose(2, 600000); lose(3, 1200000); await tick();
  assert.strictEqual(e.st.pushes.length, 1, 'first one alerts despite the daily cap');
  lose(4, 3600000 + 120000); await tick();
  assert.strictEqual(e.st.pushes.length, 2); assert.match(e.st.pushes[1].body, /ועוד 2 מאז ההתראה הקודמת/);
  assert.strictEqual(e.st.v.health.events.message_lost.count, 4, 'every occurrence counted');
  assert.strictEqual(T.overview(e.owner).body.health.issues.find((i) => i.kind === 'message_lost').count, 4, 'screen shows all of them');
});

test('non-critical alerts stay capped; the screen still shows their full count', async () => {
  const e = env(); const off = { ...e.d, killed: () => true };
  for (let i = 0; i < 30; i++) T.init({ ...off, now: T0 + i * 60000 }, { call_sid: 'o' + i, caller_id: '+972504444441' });
  await tick(); assert.strictEqual(e.st.pushes.length, 1);
  assert.strictEqual(T.overview(e.owner).body.health.issues[0].count, 30);
});

test('personal data: transcripts, summaries, messages and caller numbers are gone after 30 days; usage totals remain', () => {
  const e = env(); init(e, 1); post(e, postRaw(1, { fields: { subject: 'פרטי' }, summary: 'סיכום אישי' }), 60000);
  assert.ok(e.st.v.calls['sip-1'].transcript.length > 0);
  T.sweep(at(e, 31 * 86400000));
  const dump = JSON.stringify(e.st.v);
  assert.ok(!dump.includes('סיכום אישי') && !dump.includes('פרטי') && !dump.includes('+972504444401'));
  assert.deepStrictEqual(e.st.v.messages, []); assert.deepStrictEqual(e.st.v.calls, {});
});

test('state from the version installed today (no health block, old messages) loads and upgrades transparently', () => {
  const e = env();
  e.st.v = { calls: { old: { id: 'old', from: '+972504444441', state: 'ended', startedAt: T0 - 3600000, transfers: 0 } }, alias: {}, messages: [{ id: 'm0', callId: 'old', at: T0 - 3600000, from: '+972504444441', name: 'ישן', callback: '', subject: 's', urgency: 'normal', text: '', read: false }], contacts: [], settings: { ownerNumber: '', mayaNumber: MAYA, forwardingNumbers: [], phoneAgentId: AGENT, messageNotify: 'urgent' }, dials: {}, seen: {}, usage: { day: new Date(T0).toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' }), month: new Date(T0).toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' }).slice(0, 7), callsToday: 0, dialsToday: 0, costMonthUsd: 1.5 }, transfers: [] };
  const ov = T.overview(e.owner).body;
  assert.strictEqual(ov.messages[0].name, 'ישן'); assert.strictEqual(ov.calls.length, 1); assert.deepStrictEqual(ov.health.issues, []);
  assert.strictEqual(ov.usage.costMonthUsd, 1.5);
});
