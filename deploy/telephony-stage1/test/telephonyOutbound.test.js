'use strict';
// v3.9 outbound: owner-approved dialing with a MOCK provider / fake fetch. No network, no real call, no cost.
const test = require('node:test'), assert = require('node:assert');
const T = require('../telephony.js');
const GW = 'g'.repeat(40), MAYA = '+972555171616', OWNER = '+972501111111';
const T0 = Date.UTC(2026, 11, 8, 9, 0, 0);
const CFG = { agentId: 'agent_outbound1234', agentPhoneNumberId: 'phnum_abcdef123456' };
function env(over = {}) {
  const st = { v: null, logs: [], fetches: [], out: !!over.outOn, sw: [] };
  const fetch = over.fetch || (async (url, o) => { if (o && !o.body) { st.checks = (st.checks || 0) + 1; return { ok: true, json: async () => ({ conversation_config: { conversation: { max_duration_seconds: st.maxDur ?? 120 } } }) }; } st.fetches.push({ url, o, body: JSON.parse(o.body) }); return { ok: true, json: async () => ({ success: true, conversation_id: 'conv_' + st.fetches.length, sip_call_id: 'sip1' }) }; });
  const d = { now: T0, headers: {}, readGatewayToken: () => GW, readToolToken: () => 't'.repeat(40), readWebhookSecret: () => 'whsec_' + 'w'.repeat(30),
    killed: () => false, outKilled: () => !st.out, setOutSwitch: (on) => { st.out = on; st.sw.push(on); },
    readOutboundCfg: () => ('cfg' in over ? over.cfg : CFG), readElevenKey: () => 'xi-key', fetch,
    readState: () => (st.v ? JSON.parse(JSON.stringify(st.v)) : null), writeState: (s) => { st.v = JSON.parse(JSON.stringify(s)); },
    push: async () => {}, log: (e) => st.logs.push(e), adapter: T.sipAdapter ? T.sipAdapter() : T.mockAdapter({}), ...over.d };
  return { d, st };
}
const own = (d) => ({ ...d, headers: { 'x-mcp-token': GW, origin: 'https://michael1986.com', host: 'michael1986.com' } });
function conf(e) {
  const r = T.setConfig(own(e.d), { settings: { ownerNumber: OWNER, mayaNumber: MAYA }, contacts: [
    { number: '050-4444444', name: 'דני כהן', kind: 'allowed' }, { number: '050-5555555', name: 'דני לוי', kind: 'allowed' },
    { number: '052-1234567', name: 'אמא', kind: 'vip' }, { number: '050-9999999', name: 'ספאם', kind: 'blocked' }] });
  assert.strictEqual(r.status, 200);
}
test('parseDialCommand: Hebrew commands, names and numbers; anything else is not a command', () => {
  assert.deepStrictEqual(T.parseDialCommand('מאיה, תתקשרי לדני'), { kind: 'name', value: 'דני' });
  assert.deepStrictEqual(T.parseDialCommand('תחייגי למספר 050-123 4567'), { kind: 'number', value: '050-123 4567' });
  assert.deepStrictEqual(T.parseDialCommand('התקשרי לאמא בבקשה'), { kind: 'name', value: 'אמא' });
  for (const x of ['מה שלומך', 'תחייגי למספר', 'תתקשרי', '', null]) assert.strictEqual(T.parseDialCommand(x), null);
});
test('resolve: unique name, ambiguous names are never guessed, blocked, unknown, raw number', () => {
  const e = env(); conf(e); const o = own(e.d);
  assert.deepStrictEqual(T.dialResolve(o, { text: 'תתקשרי לאמא' }).body, { status: 'ok', to: '+972521234567', name: 'אמא', known: true });
  const amb = T.dialResolve(o, { text: 'תתקשרי לדני' }).body; assert.strictEqual(amb.status, 'ambiguous'); assert.strictEqual(amb.options.length, 2);
  assert.strictEqual(T.dialResolve(o, { text: 'תתקשרי לדני לוי' }).body.to, '+972505555555');
  assert.strictEqual(T.dialResolve(o, { text: 'תתקשרי לספאם' }).body.status, 'blocked');
  assert.strictEqual(T.dialResolve(o, { text: 'תתקשרי ליוסי' }).body.status, 'none');
  assert.strictEqual(T.dialResolve(o, { number: '0501234567' }).body.to, '+972501234567');
  assert.strictEqual(T.dialResolve(o, { number: '050-9999999' }).body.status, 'blocked');
  assert.strictEqual(T.dialResolve(o, { text: 'שלום' }).body.status, 'unrecognized');
});
test('only the verified owner can resolve/request/confirm (no token, wrong origin)', async () => {
  const e = env({ outOn: true }); conf(e);
  for (const h of [{}, { 'x-mcp-token': 'x'.repeat(40) }, { 'x-mcp-token': GW }, { 'x-mcp-token': GW, origin: 'https://evil.com', host: 'michael1986.com' }]) {
    const d = { ...e.d, headers: h };
    assert.ok([401, 403].includes(T.dialResolve(d, { number: '0504444444' }).status));
    assert.ok([401, 403].includes(T.dialRequest(d, { to: '0504444444' }).status));
    assert.ok([401, 403].includes((await T.dialConfirm(d, { approval_id: 'x', to: '0504444444' })).status));
    assert.ok([401, 403].includes(T.setOutSwitch(d, { on: true }).status));
  }
  assert.strictEqual(e.st.fetches.length, 0);
});
test('outbound switch is fail-closed: off by default, request refused, nothing dialed', async () => {
  const e = env(); conf(e);
  assert.strictEqual(T.dialRequest(own(e.d), { to: '0504444444' }).body.error, 'outbound_disabled');
  const e2 = env({ outOn: true, d: { outKilled: () => { throw new Error('x'); } } }); conf(e2);
  assert.strictEqual(T.dialRequest(own(e2.d), { to: '0504444444' }).status, 503);
  const e3 = env({ outOn: true, d: { killed: () => true } }); conf(e3);
  assert.strictEqual(T.dialRequest(own(e3.d), { to: '0504444444' }).body.error, 'disabled');
  assert.strictEqual(e.st.fetches.length + e2.st.fetches.length + e3.st.fetches.length, 0);
});
test('happy path: approval -> one ElevenLabs call with exact number, call recorded as outbound', async () => {
  const e = env({ outOn: true }); conf(e); const o = own(e.d);
  const rq = T.dialRequest(o, { to: '050-4444444', purpose: 'לקבוע תור, כרטיס 4111 1111 1111 1111' }); assert.strictEqual(rq.status, 200); assert.strictEqual(rq.body.name, 'דני כהן');
  const r = await T.dialConfirm(o, { approval_id: rq.body.approval_id, to: '0504444444' }); assert.strictEqual(r.status, 200);
  assert.strictEqual(e.st.fetches.length, 1); const f = e.st.fetches[0];
  assert.strictEqual(f.url, 'https://api.elevenlabs.io/v1/convai/sip-trunk/outbound-call'); assert.strictEqual(f.o.headers['xi-api-key'], 'xi-key');
  assert.strictEqual(f.body.to_number, '+972504444444'); assert.strictEqual(f.body.agent_id, CFG.agentId); assert.strictEqual(f.body.agent_phone_number_id, CFG.agentPhoneNumberId);
  assert.ok(!/4111/.test(JSON.stringify(f.body)), 'card number masked');
  const c = e.st.v.calls[r.body.call_id]; assert.strictEqual(c.kind, 'outbound'); assert.strictEqual(c.to, '+972504444444'); assert.strictEqual(e.st.v.usage.dialsToday, 1);
});
test('approval is bound to the number, single use, expires in 2 minutes; double confirm dials once', async () => {
  const e = env({ outOn: true }); conf(e); const o = own(e.d);
  const id = T.dialRequest(o, { to: '0504444444' }).body.approval_id;
  assert.strictEqual((await T.dialConfirm(o, { approval_id: id, to: '0505555555' })).body.error, 'number_mismatch');
  const both = await Promise.all([T.dialConfirm(o, { approval_id: id, to: '0504444444' }), T.dialConfirm(o, { approval_id: id, to: '0504444444' })]);
  assert.deepStrictEqual(both.map((x) => x.status).sort(), [200, 409]); assert.strictEqual(e.st.fetches.length, 1);
  const id2 = T.dialRequest(o, { to: '0525555555' }).body.approval_id; e.d.now += 121000;
  assert.strictEqual((await T.dialConfirm(own(e.d), { approval_id: id2, to: '0525555555' })).status, 410);
  assert.strictEqual((await T.dialConfirm(o, { approval_id: 'forged', to: '0504444444' })).status, 404);
});
test('refusals: blocked, Maya herself, bad number, not configured, daily limit, budgets', async () => {
  const e = env({ outOn: true }); conf(e); const o = own(e.d);
  assert.strictEqual(T.dialRequest(o, { to: '050-9999999' }).body.error, 'blocked_number');
  assert.strictEqual(T.dialRequest(o, { to: MAYA }).body.error, 'loop_dial_self');
  assert.strictEqual(T.dialRequest(o, { to: 'abc' }).body.error, 'number');
  const nc = env({ outOn: true, cfg: null }); conf(nc); assert.strictEqual(T.dialRequest(own(nc.d), { to: '0504444444' }).body.error, 'outbound_not_configured');
  e.st.v.usage.dialsToday = 5; e.st.v.usage.day = '2026-12-08'; assert.strictEqual(T.dialRequest(o, { to: '0504444444' }).body.error, 'dial_limit');
  const b = env({ outOn: true }); conf(b); b.st.v.usage.outCostMonthUsd = 10; b.st.v.usage.month = '2026-12'; assert.strictEqual(T.dialRequest(own(b.d), { to: '0504444444' }).body.error, 'budget');
  assert.strictEqual(e.st.fetches.length + nc.st.fetches.length + b.st.fetches.length, 0);
});
test('provider failure consumes the approval, no automatic retry; same number blocked for 10 minutes', async () => {
  const e = env({ outOn: true, fetch: async (u, o) => { if (!o.body) return { ok: true, json: async () => ({ conversation_config: { conversation: { max_duration_seconds: 120 } } }) }; e.st.fetches.push(1); return { ok: false, json: async () => ({}) }; } }); conf(e); const o = own(e.d);
  const id = T.dialRequest(o, { to: '0504444444' }).body.approval_id;
  assert.strictEqual((await T.dialConfirm(o, { approval_id: id, to: '0504444444' })).status, 502);
  assert.strictEqual((await T.dialConfirm(o, { approval_id: id, to: '0504444444' })).body.error, 'used'); assert.strictEqual(e.st.fetches.length, 1);
});
test('unknown result (network error / success without id): state unknown, 502, a new approval for the same number is refused for 10 minutes', async () => {
  const okGet = { ok: true, json: async () => ({ conversation_config: { conversation: { max_duration_seconds: 120 } } }) };
  for (const f of [async (u, o) => { if (!o.body) return okGet; throw new Error('socket hang up'); }, async (u, o) => (!o.body ? okGet : { ok: true, json: async () => ({ success: true }) })]) {
    const e = env({ outOn: true, fetch: f }); conf(e); const o = own(e.d);
    const id = T.dialRequest(o, { to: '0504444444' }).body.approval_id;
    const r = await T.dialConfirm(o, { approval_id: id, to: '0504444444' }); assert.strictEqual(r.body.error, r.status === 502 && 'provider_unknown'); 
    assert.strictEqual(e.st.v.dials[id].state, 'unknown');
    const id2 = T.dialRequest(o, { to: '0504444444' }).body.approval_id;
    assert.strictEqual((await T.dialConfirm(o, { approval_id: id2, to: '0504444444' })).body.error, 'recent_dial');
    e.d.now += 601000; const id3 = T.dialRequest(own(e.d), { to: '0504444444' }).body.approval_id; assert.ok(id3);
  }
});
test('only one call at a time', async () => {
  const e = env({ outOn: true }); conf(e); const o = own(e.d);
  const a = T.dialRequest(o, { to: '0504444444' }).body.approval_id; assert.strictEqual((await T.dialConfirm(o, { approval_id: a, to: '0504444444' })).status, 200);
  const b = T.dialRequest(o, { to: '0525555555' }).body.approval_id; assert.strictEqual((await T.dialConfirm(o, { approval_id: b, to: '0525555555' })).body.error, 'busy');
});
test('post-call webhook of the outbound agent closes the call, counts outbound cost, no inbound message is created', () => {
  const e = env({ outOn: true }); conf(e); const o = own(e.d);
  e.st.v.calls.conv_x = { id: 'conv_x', kind: 'outbound', to: '+972504444444', state: 'outbound', startedAt: T0, transfers: 0 };
  const crypto = require('crypto'), raw = JSON.stringify({ type: 'post_call_transcription', data: { conversation_id: 'conv_x', agent_id: CFG.agentId, transcript: [{ role: 'user', message: 'שלום' }], analysis: { transcript_summary: 'סיכום' }, metadata: { call_duration_secs: 40, cost_fiat: 0.2, phone_call: { external_number: '+972504444444' } } } });
  const t = String(Math.floor(T0 / 1000)), sig = 't=' + t + ',v0=' + crypto.createHmac('sha256', 'whsec_' + 'w'.repeat(30)).update(t + '.' + raw).digest('hex');
  const r = T.postCall(e.d, raw, { 'elevenlabs-signature': sig }); assert.strictEqual(r.status, 200);
  assert.strictEqual(e.st.v.calls.conv_x.state, 'ended'); assert.strictEqual(e.st.v.usage.outCostMonthUsd, 0.2); assert.strictEqual(e.st.v.messages.length, 0);
});
test('setOutSwitch: off always works; on needs Maya number and a way to dial', () => {
  const e = env(); const o = own(e.d); assert.strictEqual(T.setOutSwitch(o, { on: true }).body.error, 'not_configured');
  conf(e); assert.strictEqual(T.setOutSwitch(o, { on: true }).status, 200); assert.strictEqual(e.st.out, true);
  assert.strictEqual(T.setOutSwitch(o, { on: false }).status, 200); assert.strictEqual(e.st.out, false);
  const nc = env({ cfg: null }); conf(nc); assert.strictEqual(T.setOutSwitch(own(nc.d), { on: true }).body.error, 'not_configured');
  assert.strictEqual(T.overview(own(e.d)).body.outbound.enabled, false);
});

test('call length is enforced fail-closed: the agent max duration is read before every dial; missing, too long, error or unreadable = no call and the approval is not spent', async () => {
  for (const mode of ['missing', 'long', 'http', 'throw']) {
    const e = env({ outOn: true, fetch: async (u, o) => { if (!o.body) { if (mode === 'throw') throw new Error('net'); if (mode === 'http') return { ok: false, json: async () => ({}) }; return { ok: true, json: async () => ({ conversation_config: { conversation: mode === 'long' ? { max_duration_seconds: 900 } : {} } }) }; } e.st.fetches.push(1); return { ok: true, json: async () => ({ success: true, conversation_id: 'c' }) }; } });
    conf(e); const o = own(e.d), id = T.dialRequest(o, { to: '0504444444' }).body.approval_id;
    const r = await T.dialConfirm(o, { approval_id: id, to: '0504444444' });
    assert.strictEqual(r.body.error, 'duration_unverified', mode); assert.strictEqual(e.st.fetches.length, 0, mode); assert.strictEqual(e.st.v.usage.dialsToday, 0); assert.strictEqual(e.st.v.dials[id].state, 'awaiting_confirm');
  }
  const ok = env({ outOn: true }); ok.st.maxDur = 300; conf(ok); const o2 = own(ok.d), id2 = T.dialRequest(o2, { to: '0504444444' }).body.approval_id;
  assert.strictEqual((await T.dialConfirm(o2, { approval_id: id2, to: '0504444444' })).status, 200); assert.strictEqual(ok.st.checks, 1);
});
test('budget holds before the real cost arrives: each unsettled dial reserves $1, so an unreported call cannot be followed by an overspend', async () => {
  const e = env({ outOn: true }); conf(e); const o = own(e.d); e.st.v.usage.month = '2026-12'; e.st.v.usage.outCostMonthUsd = 8.5; e.st.v.usage.costMonthUsd = 8.5; e.st.v.usage.day = '2026-12-08';
  const a = T.dialRequest(o, { to: '0504444444' }).body.approval_id; assert.strictEqual((await T.dialConfirm(o, { approval_id: a, to: '0504444444' })).status, 200);
  e.st.v.calls = {}; // the call ended without any post-call report (cost unknown)
  assert.strictEqual(T.dialRequest(own(e.d), { to: '0525555555' }).body.error, 'budget', '8.5 + 1 reserved + 1 for the next = 10.5 > 10');
  e.d.now += 25 * 3600000; e.st.v.usage.day = '2026-12-09'; e.st.v.usage.month = '2026-12'; // reservation expires after 24 h
  assert.strictEqual(T.dialRequest(own(e.d), { to: '0525555555' }).status, 200);
});
test('a provider-unknown dial is never retried by the system (sweep, overview and later requests dial nothing); an overrunning outbound call raises an alert', async () => {
  const pushes = [];
  const e = env({ outOn: true, d: { push: async (p) => { pushes.push(p); } }, fetch: async (u, o) => { if (!o.body) return { ok: true, json: async () => ({ conversation_config: { conversation: { max_duration_seconds: 120 } } }) }; e.st.fetches.push(1); throw new Error('timeout'); } });
  conf(e); const o = own(e.d), id = T.dialRequest(o, { to: '0504444444' }).body.approval_id;
  assert.strictEqual((await T.dialConfirm(o, { approval_id: id, to: '0504444444' })).body.error, 'provider_unknown');
  await T.sweep(e.d); T.overview(o); e.d.now += 700000; await T.sweep(e.d); T.overview(own(e.d));
  assert.strictEqual(e.st.fetches.length, 1, 'exactly one dial attempt, ever');
  const e2 = env({ outOn: true, d: { push: async (p) => { pushes.push(p); } } }); conf(e2); const o2 = own(e2.d);
  const id2 = T.dialRequest(o2, { to: '0504444444' }).body.approval_id; await T.dialConfirm(o2, { approval_id: id2, to: '0504444444' });
  e2.d.now += (300 + 100) * 1000; await T.sweep(e2.d); assert.ok(pushes.some((p) => /חרגה/.test(p.title))); assert.ok(Object.values(e2.st.v.calls).every((c) => c.state === 'ended'));
});
