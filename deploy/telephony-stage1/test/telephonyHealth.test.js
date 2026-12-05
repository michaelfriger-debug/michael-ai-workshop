'use strict';
// Backup messages from the post-call analysis + health monitoring. No network, no provider, no ElevenLabs call, no cost.
const test = require('node:test'), assert = require('node:assert'), crypto = require('crypto');
const T = require('../telephony.js');
const GW = 'g'.repeat(40), TOOL = 't'.repeat(40), WH = 'whsec_' + 'w'.repeat(30);
const MAYA = '+97233000001', CALLER = '+972504444444', AGENT = 'agent_8001m92cek3sea5shenwnwmmemcn';
const T0 = Date.UTC(2026, 11, 7, 9, 0, 0);
function env(o = {}) {
  T._resetHealthMemory();
  const st = { v: null, pushes: [], logs: [], writes: 0 };
  const d = {
    now: T0, headers: { 'x-tel-tool-token': TOOL }, readGatewayToken: () => GW, readToolToken: () => (o.noTool ? '' : TOOL), readWebhookSecret: () => (o.noHook ? '' : WH), readTwilioAuth: () => '',
    killed: () => !!o.off, readState: () => (st.v ? JSON.parse(JSON.stringify(st.v)) : null), writeState: (s) => { st.writes += 1; st.v = JSON.parse(JSON.stringify(s)); },
    push: async (p) => { st.pushes.push(p); }, log: (e) => st.logs.push(e), adapter: T.sipAdapter(),
  };
  const owner = { ...d, killed: () => false, headers: { 'x-mcp-token': GW, origin: 'https://michael1986.com', host: 'michael1986.com' } };
  assert.strictEqual(T.setConfig(owner, { settings: { mayaNumber: MAYA, phoneAgentId: AGENT } }).status, 200);
  return { d, st, owner };
}
const tick = () => new Promise((r) => setImmediate(r));
const sign = (raw, t) => 't=' + t + ',v0=' + crypto.createHmac('sha256', WH).update(t + '.' + raw).digest('hex');
const init = (e, o = {}) => T.init(e.d, { caller_id: CALLER, called_number: MAYA, agent_id: AGENT, call_sid: 'sip-1', conversation_id: 'conv_1', ...o });
const dc = (fields) => Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, { data_collection_id: k, value: v, rationale: 'r' }]));
const post = (e, { fields = {}, summary = '', userSaid = 'שלום, זה דני', at = e.d.now, conv = 'conv_1', sid = 'sip-1' } = {}) => {
  const raw = JSON.stringify({ type: 'post_call_transcription', data: { agent_id: AGENT, conversation_id: conv, transcript: [{ role: 'agent', message: 'שלום' }, ...(userSaid ? [{ role: 'user', message: userSaid }] : [])], analysis: { transcript_summary: summary, data_collection_results: dc(fields) }, metadata: { call_duration_secs: 40, cost_fiat: 0.05, phone_call: { external_number: CALLER, call_sid: sid } } } });
  return T.postCall({ ...e.d, now: at }, raw, { 'elevenlabs-signature': sign(raw, Math.floor(at / 1000)) });
};

// ---------- backup messages ----------
test('backup: tool never called -> message recovered from the analysis, marked complete, source post_call', async () => {
  const e = env(); init(e);
  assert.strictEqual(post(e, { fields: { caller_name: 'דני', subject: 'הרכב מוכן', callback_number: '', urgency: 'normal', details: 'אפשר לאסוף' }, summary: 'דני מהמוסך' }).status, 200);
  const m = e.st.v.messages; assert.strictEqual(m.length, 1);
  assert.deepStrictEqual([m[0].source, m[0].complete, m[0].name, m[0].subject, m[0].callback, m[0].urgency, m[0].text], ['post_call', true, 'דני', 'הרכב מוכן', CALLER, 'normal', 'אפשר לאסוף']);
  await tick(); assert.strictEqual(e.st.pushes.length, 0, 'normal urgency: no push');
});

test('backup: no duplicates — tool message wins; replayed post-call and late tool call add nothing', () => {
  const e = env(); init(e);
  assert.strictEqual(T.takeMessage(e.d, { call_id: 'sip-1', name: 'דני', subject: 'רכב' }).status, 200);
  post(e, { fields: { subject: 'משהו אחר' }, summary: 's' });
  post(e, { fields: { subject: 'משהו אחר' }, summary: 's', at: e.d.now + 1000 });
  assert.strictEqual(e.st.v.messages.length, 1); assert.strictEqual(e.st.v.messages[0].source, 'tool');
  const f = env(); init(f); post(f, { fields: { subject: 'נושא' }, summary: 's' });
  assert.strictEqual(T.takeMessage(f.d, { call_id: 'sip-1', name: 'x' }).body.duplicate, true); assert.strictEqual(f.st.v.messages.length, 1);
});

test('backup: nothing invented — missing fields stay empty, no subject = incomplete, urgency high only if stated, junk urgency = normal', async () => {
  const e = env(); init(e); post(e, { fields: {}, summary: 'המתקשר ביקש שיחזרו אליו' });
  const m = e.st.v.messages[0];
  assert.deepStrictEqual([m.complete, m.subject, m.name, m.urgency, m.text], [false, '', '', 'normal', 'המתקשר ביקש שיחזרו אליו']);
  const u = env(); init(u); post(u, { fields: { subject: 'דחוף', urgency: 'HIGH' } });
  assert.strictEqual(u.st.v.messages[0].urgency, 'high'); await tick(); assert.strictEqual(u.st.pushes.length, 1); assert.match(u.st.pushes[0].title, /הודעה/);
  const j = env(); init(j); post(j, { fields: { subject: 'x', urgency: 'סופר דחוף', callback_number: 'לא יודע' } });
  assert.strictEqual(j.st.v.messages[0].urgency, 'normal'); assert.strictEqual(j.st.v.messages[0].callback, CALLER, 'invalid callback falls back to the real caller id');
  const n = env(); init(n, { caller_id: '' }); post(n, { fields: { subject: 'נושא' } });
  assert.strictEqual(n.st.v.messages[0].complete, false, 'no callback number at all = incomplete');
});

test('backup: caller said nothing -> no message, no alert; caller spoke but nothing recoverable -> no fake message, one alert', async () => {
  const e = env(); init(e); post(e, { userSaid: '' }); await tick();
  assert.strictEqual(e.st.v.messages.length, 0); assert.strictEqual(e.st.pushes.length, 0);
  const f = env(); init(f); post(f, { fields: {}, summary: '' }); await tick();
  assert.strictEqual(f.st.v.messages.length, 0); assert.strictEqual(f.st.pushes.length, 1); assert.match(f.st.pushes[0].title, /בלי הודעה/);
  assert.strictEqual(f.st.v.health.events.message_lost.count, 1);
});

test('backup: privacy — recovered messages are deleted after 30 days like all messages; field lengths capped', () => {
  const e = env(); init(e); post(e, { fields: { subject: 'x'.repeat(5000), caller_name: 'y'.repeat(500), details: 'z'.repeat(9000) } });
  const m = e.st.v.messages[0]; assert.strictEqual(m.subject.length, 300); assert.strictEqual(m.name.length, 80); assert.strictEqual(m.text.length, 2000);
  T.sweep({ ...e.d, now: T0 + 31 * 86400000 }); assert.strictEqual(e.st.v.messages.length, 0);
});

test('backup: browser Maya conversations are never turned into messages', () => {
  const e = env();
  const raw = JSON.stringify({ data: { agent_id: 'agent_2501m8shh0jeetftx3jgemhscsbw', conversation_id: 'web', transcript: [{ role: 'user', message: 'hi' }], analysis: { data_collection_results: dc({ subject: 'x' }) }, metadata: {} } });
  assert.strictEqual(T.postCall(e.d, raw, { 'elevenlabs-signature': sign(raw, Math.floor(T0 / 1000)) }).body.ignored, 'not_a_phone_call');
  assert.strictEqual(e.st.v.messages.length, 0);
});

// ---------- health monitoring ----------
test('health: overview shows readiness booleans and last successful webhooks, never secret values', () => {
  const e = env(); init(e); T.takeMessage(e.d, { call_id: 'sip-1', name: 'x' }); post(e, {});
  const h = T.overview(e.owner).body.health;
  assert.deepStrictEqual(h.readiness, { toolToken: true, webhookSecret: true, mayaNumber: true, phoneAgentId: true });
  assert.ok(h.lastOk.init && h.lastOk.tool && h.lastOk.post); assert.deepStrictEqual(h.issues, []);
  const json = JSON.stringify(T.overview(e.owner).body); assert.ok(!json.includes(TOOL) && !json.includes(WH));
  const m = env({ noTool: true, noHook: true }); assert.deepStrictEqual(T.overview(m.owner).body.health.readiness, { toolToken: false, webhookSecret: false, mayaNumber: true, phoneAgentId: true });
});

test('health: wrong tokens/signatures alert once above the threshold; below it nothing; flood writes state at most once per window', async () => {
  const e = env(); const bad = { ...e.d, headers: { 'x-tel-tool-token': 'x'.repeat(40) } };
  for (let i = 0; i < T.HEALTH.authThreshold - 1; i++) T.init(bad, {});
  await tick(); assert.strictEqual(e.st.pushes.length, 0);
  const w0 = e.st.writes;
  for (let i = 0; i < 500; i++) T.takeMessage(bad, {});
  await tick(); assert.strictEqual(e.st.pushes.length, 1); assert.match(e.st.pushes[0].title, /גישה/);
  assert.strictEqual(e.st.writes - w0, 1, 'one state write for 500 refused requests');
  const raw = '{"data":{}}'; for (let i = 0; i < 20; i++) T.postCall(e.d, raw, { 'elevenlabs-signature': 't=1,v0=00' });
  await tick(); assert.strictEqual(e.st.pushes.length, 1, 'same kind throttled');
});

test('health: not configured yet (no token on the server) = expected refusal, not an incident', async () => {
  const e = env({ noTool: true, noHook: true });
  for (let i = 0; i < 50; i++) { T.init(e.d, {}); T.postCall(e.d, '{}', { 'elevenlabs-signature': 't=1,v0=00' }); }
  await tick(); assert.strictEqual(e.st.pushes.length, 0);
});

test('health: throttle — one alert per kind per 6h, max 4 a day, counts keep growing; quiet after that', async () => {
  const e = env({ off: true });
  for (let i = 0; i < 10; i++) T.init({ ...e.d, now: T0 + i * 60000 }, { call_id: 'c' + i, caller_id: CALLER });
  await tick(); assert.strictEqual(e.st.pushes.length, 1); assert.match(e.st.pushes[0].title, /כבוי/);
  assert.strictEqual(e.st.v.health.events.calls_while_off.count, 10);
  T.init({ ...e.d, now: T0 + 6 * 3600000 + 1 }, { call_id: 'late', caller_id: CALLER }); await tick(); assert.strictEqual(e.st.pushes.length, 2);
  const s = env(); init(s);
  T.takeMessage(s.d, { call_id: 'nope' }); post(s, { fields: {}, summary: '' }); // tool_unknown_call + message_lost
  s.st.v.calls['sip-1'] = { id: 'sip-1', state: 'screening', startedAt: T0 - 3600000, transfers: 0 }; s.st.v.calls.x = { id: 'x', state: 'screening', startedAt: T0 - 3600000, transfers: 0 };
  await T.sweep(s.d); // post_call_missing
  const t2 = env({ noTool: true }); await T.sweep(t2.d); // config_broken
  await tick();
  assert.strictEqual(s.st.pushes.length, 3); assert.strictEqual(t2.st.pushes.length, 1);
  s.st.v.health.alertsToday = 4; s.st.v.health.alertDay = new Date(T0).toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' });
  const before = s.st.pushes.length; T.init({ ...s.d, killed: () => true }, { call_id: 'q', caller_id: CALLER }); await tick();
  assert.strictEqual(s.st.pushes.length, before, 'daily cap');
});

test('health: monitoring places no calls and spends nothing — sweep never touches the provider when nothing is overrunning', async () => {
  let providerCalls = 0;
  const e = env(); e.d.adapter = { name: 'sip', capabilities: () => ({ serverTransfer: false, serverHangup: false }), transfer: async () => { providerCalls++; }, dial: async () => { providerCalls++; }, hangup: async () => { providerCalls++; } };
  for (let i = 0; i < 60; i++) await T.sweep({ ...e.d, now: T0 + i * 60000 });
  assert.strictEqual(providerCalls, 0); await tick(); assert.strictEqual(e.st.pushes.length, 0, 'healthy + configured = silent');
});

test('health: issues older than 7 days hidden, older than 30 days purged', () => {
  const e = env({ off: true }); T.init(e.d, { call_id: 'a', caller_id: CALLER });
  assert.strictEqual(T.overview({ ...e.owner, now: T0 + 8 * 86400000 }).body.health.issues.length, 0);
  T.sweep({ ...e.d, now: T0 + 31 * 86400000 }); assert.deepStrictEqual(e.st.v.health.events, {});
});
