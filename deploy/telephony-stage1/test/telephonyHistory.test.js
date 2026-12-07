'use strict';
// v3.4: call history, transcripts, audio proxy (no storage), prepared deletion. Fake ElevenLabs (elFetch), no network, no cost.
const test = require('node:test'), assert = require('node:assert');
const T = require('../telephony.js');
const GW = 'g'.repeat(40), BA = 'agent_2501m8shh0jeetftx3jgemhscsbw', PA = 'agent_8001m92cek3sea5shenwnwmmemcn', T0 = Date.UTC(2026, 11, 8, 9, 0, 0);
const C1 = 'conv_AAAAAAAA11111111', C2 = 'conv_BBBBBBBB22222222', C3 = 'conv_CCCCCCCC33333333', OTHER = 'conv_OTHEROTHER999999';
function world() {
  const w = { calls: [], deleted: [], convs: {
    [C1]: { agent_id: BA, status: 'done', has_audio: true, metadata: { start_time_unix_secs: 1796647392, call_duration_secs: 158, conversation_initiation_source: 'js_sdk', termination_reason: 'Client disconnected: 1000' }, analysis: { call_successful: 'success', transcript_summary: 'כרטיס 4580 1234 5678 9010 ביקש לחזור' },
      transcript: [{ role: 'agent', message: 'שלום', time_in_call_secs: 0 }, { role: 'user', message: 'הכרטיס שלי 4580 1234 5678 9010', time_in_call_secs: 4 }, { role: 'agent', message: null, tool_calls: [{}] }] },
    [C2]: { agent_id: BA, status: 'failed', has_audio: false, metadata: { start_time_unix_secs: 1796638916, call_duration_secs: 83, conversation_initiation_source: 'react_sdk' }, transcript: [] },
    [C3]: { agent_id: PA, status: 'done', has_audio: true, deleted_audio_at_time_unix_secs: 1796700000, metadata: { start_time_unix_secs: 1796600000, call_duration_secs: 20, conversation_initiation_source: 'sip_trunk' }, transcript: [{ role: 'user', message: 'היי' }] },
    [OTHER]: { agent_id: 'agent_ZZZZZZZZZZZZ', status: 'done', has_audio: true, metadata: {}, transcript: [{ role: 'user', message: 'סוד' }] } }, audio: Buffer.from('ID3-fake-mp3-bytes') };
  w.elFetch = async (p, o = {}) => {
    w.calls.push({ p, m: o.method });
    if (w.down) throw new Error('network');
    if (o.method === 'DELETE') { if (w.delStatus) return { status: w.delStatus }; w.deleted.push(p); return { status: 200 }; }
    let m;
    if ((m = p.match(/^\/v1\/convai\/conversations\?agent_id=([^&]+)/))) { const a = decodeURIComponent(m[1]); const conversations = Object.entries(w.convs).filter(([, c]) => c.agent_id === a).map(([id, c]) => ({ conversation_id: id, agent_id: a, start_time_unix_secs: c.metadata.start_time_unix_secs, call_duration_secs: c.metadata.call_duration_secs, status: c.status, call_successful: c.analysis ? c.analysis.call_successful : 'failure', call_summary_title: 'כותרת 4111 1111 1111 1111', conversation_initiation_source: c.metadata.conversation_initiation_source, user_message_count: 3, main_language: 'he', cost_fiat: 0.285044 })); return { status: 200, json: { conversations, has_more: !!w.more, next_cursor: w.more ? 'abc123==' : null } }; }
    if ((m = p.match(/^\/v1\/convai\/conversations\/(conv_[A-Za-z0-9]+)\/audio$/))) { if (w.audioStatus) return { status: w.audioStatus }; return { status: 200, buffer: w.audio, type: w.audioType || 'audio/mpeg' }; }
    if ((m = p.match(/^\/v1\/convai\/conversations\/(conv_[A-Za-z0-9]+)$/))) { const c = w.convs[m[1]]; return c ? { status: 200, json: c } : { status: 404 }; }
    return { status: 500 };
  };
  return w;
}
function env(over = {}) {
  const w = over.w || world(), st = { v: null, logs: [] };
  const d = { now: T0, headers: { 'x-mcp-token': GW, origin: 'https://michael1986.com', host: 'michael1986.com' }, readGatewayToken: () => GW, readToolToken: () => 't'.repeat(40), readWebhookSecret: () => 'x'.repeat(40), readTwilioAuth: () => 'y'.repeat(30),
    killed: () => true, browserKilled: () => true, historyKilled: () => false, historyDeleteOn: () => false, readState: () => (st.v ? JSON.parse(JSON.stringify(st.v)) : null), writeState: (s) => { st.v = JSON.parse(JSON.stringify(s)); },
    push: async () => {}, log: (e) => st.logs.push(e), adapter: T.mockAdapter({}), elFetch: w.elFetch, ...over.d };
  T._resetHistoryMemory();
  assert.strictEqual(T.setConfig(d, { settings: { ownerNumber: '+972501111111', mayaNumber: '+97233333333', browserAgentId: BA, phoneAgentId: PA } }).status, 200);
  return { d, w, st };
}
const as = (e, h) => ({ ...e.d, headers: h });

test('list: browser rows have date, duration, source, status; sensitive title masked; no secret fields', async () => {
  const e = env(); const r = await T.historyList(e.d, { agent: 'browser' });
  assert.strictEqual(r.status, 200); assert.strictEqual(r.body.rows.length, 2);
  const a = r.body.rows.find((x) => x.id === C1);
  assert.deepStrictEqual([a.agent, a.source, a.status, a.durationSec, a.startedAt, a.result], ['browser', 'web', 'done', 158, 1796647392000, 'success']);
  assert.ok(!JSON.stringify(r.body).includes('4111 1111'), 'card number masked in the title');
  assert.strictEqual(r.body.rows.find((x) => x.id === C2).status, 'failed');
  const p = await T.historyList(e.d, { agent: 'phone' }); assert.strictEqual(p.body.rows[0].source, 'other' === p.body.rows[0].source ? 'other' : 'phone');
  assert.strictEqual(p.body.rows[0].id, C3);
});
test('list: paging cursor passes through validated; bad cursor/agent refused; ElevenLabs down = 502 with no detail', async () => {
  const e = env(); e.w.more = true;
  const r = await T.historyList(e.d, { agent: 'browser' }); assert.strictEqual(r.body.nextCursor, 'abc123==');
  await T.historyList(e.d, { agent: 'browser', cursor: 'abc123==' }); assert.ok(e.w.calls.at(-1).p.includes('cursor=abc123%3D%3D'));
  assert.strictEqual((await T.historyList(e.d, { agent: 'browser', cursor: '../x?y' })).status, 400);
  assert.strictEqual((await T.historyList(e.d, { agent: 'all' })).status, 400);
  e.w.down = true; const f = await T.historyList(e.d, { agent: 'browser' }); assert.strictEqual(f.status, 502); assert.deepStrictEqual(f.body, { error: 'history_unavailable' });
});
test('auth: no/wrong gateway token, missing origin on mutation, and switch OFF are all refused before ElevenLabs is touched', async () => {
  const e = env(); const n = () => e.w.calls.length; const before = n();
  for (const h of [{}, { 'x-mcp-token': 'bad'.repeat(20), origin: 'https://michael1986.com', host: 'michael1986.com' }]) {
    assert.strictEqual((await T.historyList(as(e, h), { agent: 'browser' })).status, 401);
    assert.strictEqual((await T.historyGet(as(e, h), { id: C1 })).status, 401);
    assert.strictEqual((await T.historyAudio(as(e, h), { id: C1 })).status, 401);
    assert.strictEqual((await T.historyDelete(as(e, h), { id: C1 })).status, 401);
  }
  assert.strictEqual((await T.historyDelete(as(e, { 'x-mcp-token': GW }), { id: C1 })).status, 403, 'POST needs same-origin');
  assert.strictEqual((await T.historyGet(as(e, { 'x-mcp-token': GW, origin: 'https://evil.example', host: 'michael1986.com', 'sec-fetch-site': 'cross-site' }), { id: C1 })).status, 403, 'cross-site read refused');
  const off = { ...e.d, historyKilled: () => true };
  for (const f of [() => T.historyList(off, { agent: 'browser' }), () => T.historyGet(off, { id: C1 }), () => T.historyAudio(off, { id: C1 }), () => T.historyDelete(off, { id: C1 })]) assert.strictEqual((await f()).status, 503);
  assert.strictEqual(T.overview(off).body.history.enabled, false);
  assert.strictEqual(n(), before, 'nothing reached ElevenLabs');
});
test('detail: transcript masked, tool-only turns skipped, has_audio/has_transcript honest; calls without recording or transcript are normal answers', async () => {
  const e = env(); const r = await T.historyGet(e.d, { id: C1 });
  assert.strictEqual(r.status, 200); assert.strictEqual(r.body.transcript.length, 2); assert.strictEqual(r.body.hasAudio, true); assert.strictEqual(r.body.hasTranscript, true);
  assert.ok(!JSON.stringify(r.body).includes('4580 1234'), 'card masked in transcript and summary');
  const n = await T.historyGet(e.d, { id: C2 }); assert.strictEqual(n.status, 200); assert.deepStrictEqual([n.body.hasAudio, n.body.hasTranscript, n.body.transcript.length, n.body.status], [false, false, 0, 'failed']);
  const del = await T.historyGet(e.d, { id: C3 }); assert.strictEqual(del.status, 200); assert.deepStrictEqual([del.body.hasAudio, del.body.audioDeleted], [false, true]);
});
test('allow-list: a conversation of any other agent, an unknown one and a malformed id never leak (404/400)', async () => {
  const e = env();
  assert.strictEqual((await T.historyGet(e.d, { id: OTHER })).status, 404); assert.strictEqual((await T.historyAudio(e.d, { id: OTHER })).status, 404); assert.strictEqual((await T.historyDelete(e.d, { id: OTHER })).status, 404);
  assert.strictEqual((await T.historyGet(e.d, { id: 'conv_NOPENOPE00000000' })).status, 404);
  for (const id of ['', '../etc', 'conv_', 'conv_a/../b', 'agent_x']) assert.strictEqual((await T.historyGet(e.d, { id })).status, 400);
  assert.ok(e.w.calls.every((c) => !c.p.includes('..')), 'bad ids never reach ElevenLabs');
});
test('audio: bytes come back for the route to stream, content type whitelisted, nothing written by the module; no-recording cases are 404 not errors', async () => {
  const e = env(); const r = await T.historyAudio(e.d, { id: C1 });
  assert.strictEqual(r.status, 200); assert.ok(Buffer.isBuffer(r.audio.buffer)); assert.strictEqual(r.audio.type, 'audio/mpeg'); assert.strictEqual(r.body, null);
  assert.ok(!JSON.stringify(e.st.v).includes('ID3'), 'no audio in the state file');
  e.w.audioType = 'text/html; charset=x'; assert.strictEqual((await T.historyAudio(e.d, { id: C1 })).audio.type, 'audio/mpeg', 'unknown content type never echoed');
  e.w.audioType = 'audio/wav'; assert.strictEqual((await T.historyAudio(e.d, { id: C1 })).audio.type, 'audio/wav');
  assert.deepStrictEqual((await T.historyAudio(e.d, { id: C2 })).body, { error: 'no_audio' }); assert.deepStrictEqual((await T.historyAudio(e.d, { id: C3 })).body, { error: 'no_audio' });
  e.w.audioStatus = 404; assert.strictEqual((await T.historyAudio(e.d, { id: C1 })).status, 404);
  e.w.audioStatus = 413; assert.strictEqual((await T.historyAudio(e.d, { id: C1 })).status, 413);
  e.w.audioStatus = 500; assert.strictEqual((await T.historyAudio(e.d, { id: C1 })).status, 502);
  e.w.audioStatus = 0; e.w.audio = Buffer.alloc(T.HIST.audioMaxBytes + 1); assert.strictEqual((await T.historyAudio(e.d, { id: C1 })).status, 413);
  e.w.audio = Buffer.alloc(0); assert.strictEqual((await T.historyAudio(e.d, { id: C1 })).status, 502, 'empty body is an error, not silent audio');
});
test('rate limits bound ElevenLabs lookups (audio 60/h) and recover after the hour', async () => {
  const e = env(); for (let i = 0; i < T.HIST.audioPerHour; i++) assert.strictEqual((await T.historyAudio(e.d, { id: C1 })).status, 200);
  assert.strictEqual((await T.historyAudio(e.d, { id: C1 })).status, 429);
  assert.strictEqual((await T.historyAudio({ ...e.d, now: T0 + 3600001 }, { id: C1 })).status, 200);
});
test('delete is PREPARED only: without the second switch or confirm it changes nothing and reports the plan', async () => {
  const e = env(); await T.takeMessage; e.st.v.messages.push({ id: 'm1', convId: C1, at: T0, source: 'browser', text: 'x', subject: 'y' }); e.d.writeState(e.st.v);
  const r = await T.historyDelete(e.d, { id: C1, confirm: true }); assert.strictEqual(r.status, 200);
  assert.deepStrictEqual([r.body.dryRun, r.body.deleteEnabled, r.body.plan.local.messages, r.body.plan.elevenlabs.audio], [true, false, 1, true]);
  const armed = { ...e.d, historyDeleteOn: () => true }; const r2 = await T.historyDelete(armed, { id: C1 }); assert.strictEqual(r2.body.dryRun, true, 'armed but no confirm = still dry run');
  assert.deepStrictEqual(e.w.deleted, []); assert.strictEqual(e.st.v.messages.length, 1);
});
test('delete when armed AND confirmed: ElevenLabs first, then local records; a failed ElevenLabs delete keeps local data', async () => {
  const e = env(); e.st.v.messages.push({ id: 'm1', convId: C1, at: T0, source: 'browser', text: 'x', subject: 'y' }, { id: 'm2', convId: C2, at: T0, source: 'browser', text: 'x', subject: 'y' }); e.d.writeState(e.st.v);
  const armed = { ...e.d, historyDeleteOn: () => true };
  e.w.delStatus = 500; assert.strictEqual((await T.historyDelete(armed, { id: C1, confirm: true })).status, 502); assert.strictEqual(e.st.v.messages.length, 2);
  e.w.delStatus = 0; const r = await T.historyDelete(armed, { id: C1, confirm: true }); assert.strictEqual(r.body.deleted, true);
  assert.deepStrictEqual(e.w.deleted, ['/v1/convai/conversations/' + C1]); assert.deepStrictEqual(e.st.v.messages.map((m) => m.id), ['m2']);
});
test('overview reports history switches; the existing screens are unchanged by v3.4 (calls, messages, health still present)', async () => {
  const e = env(); const ov = T.overview(e.d).body;
  assert.deepStrictEqual(ov.history, { enabled: true, deleteEnabled: false }); for (const k of ['calls', 'messages', 'health', 'settings', 'browserMessages']) assert.ok(k in ov, k);
});
test('no secret or key ever appears in any history response', async () => {
  const e = env(); const all = JSON.stringify([await T.historyList(e.d, { agent: 'browser' }), await T.historyGet(e.d, { id: C1 }), await T.historyDelete(e.d, { id: C1 })]);
  assert.ok(!/xi-api-key|sk_|signed|token=|https?:\/\//i.test(all));
});
