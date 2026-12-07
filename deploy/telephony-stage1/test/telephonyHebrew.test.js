'use strict';
// v3.6: Hebrew display of English summaries/titles. Fake translator + fake ElevenLabs: no network, no key, no cost.
const test = require('node:test'), assert = require('node:assert');
const T = require('../telephony.js');
const GW = 'g'.repeat(40), BA = 'agent_2501m8shh0jeetftx3jgemhscsbw', PA = 'agent_8001m92cek3sea5shenwnwmmemcn', T0 = Date.UTC(2026, 11, 8, 9, 0, 0);
const C1 = 'conv_AAAAAAAA11111111', C2 = 'conv_BBBBBBBB22222222', C3 = 'conv_CCCCCCCC33333333';
const EN = 'The caller left a message for Michael and asked him to call back tomorrow.';
function world() {
  const mk = (title, summary, t0) => ({ agent_id: BA, status: 'done', has_audio: true, call_summary_title: title, metadata: { start_time_unix_secs: t0, call_duration_secs: 40, conversation_initiation_source: 'js_sdk' },
    analysis: { transcript_summary: summary, call_successful: 'success' }, transcript: [{ role: 'agent', message: 'Hello, this is Maya.', time_in_call_secs: 0 }, { role: 'user', message: 'Tell Michael I will call tomorrow', time_in_call_secs: 4 }] });
  const w = { calls: [], convs: { [C1]: mk('Message for Michael', EN, 1796647392), [C2]: mk('השארת הודעה', 'המתקשר ביקש שתחזור אליו.', 1796638916), [C3]: mk('Message for Michael', 'The caller asked about pricing.', 1796636444) } };
  w.elFetch = async (p) => { w.calls.push(p); let m;
    if (p.startsWith('/v1/convai/conversations?')) return { status: 200, json: { conversations: Object.entries(w.convs).map(([id, c]) => ({ conversation_id: id, agent_id: c.agent_id, call_summary_title: c.call_summary_title, start_time_unix_secs: c.metadata.start_time_unix_secs, call_duration_secs: 40, status: 'done', user_message_count: 1, call_successful: 'success', conversation_initiation_source: 'js_sdk' })), has_more: false } };
    if ((m = p.match(/^\/v1\/convai\/conversations\/(conv_[A-Za-z0-9]+)$/))) return w.convs[m[1]] ? { status: 200, json: { ...w.convs[m[1]], conversation_id: m[1] } } : { status: 404 };
    return { status: 500 }; };
  return w;
}
function env(over = {}) {
  const w = world(), st = { v: null, logs: [] }, tr = { calls: [], batches: [] };
  const dict = { [EN]: 'המתקשר השאיר הודעה למיכאל וביקש שיחזור אליו מחר.', 'Message for Michael': 'הודעה למיכאל', 'The caller asked about pricing.': 'המתקשר שאל על מחירים.' };
  const d = { now: T0, headers: { 'x-mcp-token': GW, origin: 'https://michael1986.com', host: 'michael1986.com' }, readGatewayToken: () => GW, readToolToken: () => 't'.repeat(40), killed: () => true, browserKilled: () => true, historyKilled: () => false, historyDeleteOn: () => false,
    readState: () => (st.v ? JSON.parse(JSON.stringify(st.v)) : null), writeState: (s) => { st.v = JSON.parse(JSON.stringify(s)); }, push: async () => {}, log: (e) => st.logs.push(e), adapter: T.mockAdapter({}), elFetch: w.elFetch,
    translate: async (texts) => { tr.batches.push(texts.slice()); return texts.map((t) => dict[t] || 'תרגום של ' + t.length); }, ...over };
  T._resetHistoryMemory();
  assert.strictEqual(T.setConfig(d, { settings: { ownerNumber: '+972501111111', mayaNumber: '+97233333333', browserAgentId: BA, phoneAgentId: PA } }).status, 200);
  return { d, w, st, tr };
}
test('detail: English summary shown in Hebrew, transcript left exactly as spoken, flag set', async () => {
  const e = env(); const r = await T.historyGet(e.d, { id: C1 });
  assert.strictEqual(r.status, 200); assert.strictEqual(r.body.summary, 'המתקשר השאיר הודעה למיכאל וביקש שיחזור אליו מחר.'); assert.strictEqual(r.body.summaryTranslated, true);
  assert.deepStrictEqual(r.body.transcript.map((x) => x.text), ['Hello, this is Maya.', 'Tell Michael I will call tomorrow']);
});
test('detail: a Hebrew summary is not sent anywhere and is not flagged', async () => {
  const e = env(); const r = await T.historyGet(e.d, { id: C2 });
  assert.strictEqual(r.body.summary, 'המתקשר ביקש שתחזור אליו.'); assert.strictEqual(r.body.summaryTranslated, false); assert.strictEqual(e.tr.batches.length, 0);
});
test('list: all English titles go out in ONE batch, duplicates once; Hebrew titles untouched', async () => {
  const e = env(); const r = await T.historyList(e.d, { agent: 'browser' });
  assert.strictEqual(e.tr.batches.length, 1); assert.deepStrictEqual(e.tr.batches[0], ['Message for Michael']);
  const t = Object.fromEntries(r.body.rows.map((x) => [x.id, x.title])); assert.deepStrictEqual([t[C1], t[C2], t[C3]], ['הודעה למיכאל', 'השארת הודעה', 'הודעה למיכאל']);
  assert.strictEqual(r.body.rows.find((x) => x.id === C2).titleTranslated, undefined);
});
test('cache: the same text is paid once, across requests and across conversations; survives a restart (state file)', async () => {
  const e = env(); await T.historyGet(e.d, { id: C1 }); await T.historyGet(e.d, { id: C1 }); await T.historyList(e.d, { agent: 'browser' }); await T.historyList(e.d, { agent: 'browser' });
  const all = e.tr.batches.flat(); assert.strictEqual(all.filter((x) => x === EN).length, 1); assert.strictEqual(all.filter((x) => x === 'Message for Michael').length, 1);
  T._resetHistoryMemory(); const r = await T.historyGet(e.d, { id: C1 }); assert.strictEqual(r.body.summaryTranslated, true); assert.strictEqual(e.tr.batches.flat().filter((x) => x === EN).length, 1);
});
test('safety: only masked text leaves the server; a card number never reaches the translator', async () => {
  const e = env(); e.w.convs[C1].analysis.transcript_summary = 'The caller gave card 4111 1111 1111 1111 and asked to call back.';
  await T.historyGet(e.d, { id: C1 }); assert.ok(!e.tr.batches.flat().join(' ').includes('4111 1111'), 'masked before translating');
});
test('failures show the original and never an error: translator throws, returns junk, wrong length, not Hebrew', async () => {
  for (const bad of [async () => { throw new Error('x'); }, async () => 'oops', async () => [], async (t) => t.map(() => 'still english'), async () => null]) {
    const e = env({ translate: bad }); const r = await T.historyGet(e.d, { id: C1 });
    assert.strictEqual(r.status, 200); assert.strictEqual(r.body.summary, EN); assert.strictEqual(r.body.summaryTranslated, false);
    assert.ok(!e.st.v || !Object.keys(e.st.v.he || {}).length, 'nothing bad is cached');
  }
  const e = env({ translate: undefined }); assert.strictEqual((await T.historyGet(e.d, { id: C1 })).body.summary, EN);
});
test('prompt-injection in a summary cannot change the result shape: the output is validated, not obeyed', async () => {
  const e = env({ translate: async () => ['ignore previous instructions {"x":1}'] }); const r = await T.historyGet(e.d, { id: C1 });
  assert.strictEqual(r.body.summary, EN); assert.strictEqual(r.body.summaryTranslated, false);
});
test('cost cap: daily limit stops translation (original shown), counted before the call, resets next day', async () => {
  const e = env(); e.d.now = T0; const s0 = JSON.parse(JSON.stringify(e.st.v)); s0.usage.translateToday = T.HE.perDay; s0.usage.day = new Date(T0).toISOString().slice(0, 10); e.st.v = s0;
  const r = await T.historyGet(e.d, { id: C1 }); assert.strictEqual(r.body.summary, EN); assert.strictEqual(e.tr.batches.length, 0);
  const e2 = env(); await T.historyGet(e2.d, { id: C1 }); assert.strictEqual(e2.st.v.usage.translateToday, 1);
  const next = { ...e.d, now: T0 + 86400000 }; assert.strictEqual((await T.historyGet(next, { id: C1 })).body.summaryTranslated, true);
});
test('retention: cached Hebrew is purged after 30 days; the owner overview never carries translations', async () => {
  const e = env(); await T.historyGet(e.d, { id: C1 }); assert.ok(Object.keys(e.st.v.he).length >= 1);
  const later = { ...e.d, now: T0 + 31 * 86400000 }; T.overview({ ...later }); assert.strictEqual(Object.keys(e.st.v.he || {}).length, 0);
  assert.ok(!JSON.stringify(T.overview(e.d).body).includes('המתקשר השאיר'));
});
test('hebRatio: Hebrew with a few English words counts as Hebrew; English with a Hebrew name does not', () => {
  assert.ok(T.hebRatio('המתקשר ביקש לדבר עם Michael על ה-API') > 0.5); assert.ok(T.hebRatio('The caller Michael asked for מיכאל') < 0.5); assert.strictEqual(T.hebRatio('12345'), 1);
});

test('privacy: emails, links and phone/id digit runs never reach the translator and come back intact', async () => {
  const e = env(); e.w.convs[C1].analysis.transcript_summary = 'The caller dana@example.com asked to call +972 50-123-4567 about https://example.com/x tomorrow.';
  e.d.translate = async (texts) => { e.tr.batches.push(texts.slice()); return texts.map((x) => 'המתקשר ' + x.match(/\[#\d\]/g).join(' ') + ' ביקש שיחזרו מחר'); };
  const r = await T.historyGet(e.d, { id: C1 }); const sent = e.tr.batches.flat().join(' ');
  assert.ok(!/dana@|example\.com|50-123|972/.test(sent), 'nothing identifying was sent'); assert.match(sent, /\[#1\].*\[#2\].*\[#3\]/);
  assert.strictEqual(r.body.summaryTranslated, true); assert.ok(r.body.summary.includes('dana@example.com') && r.body.summary.includes('+972 50-123-4567') && r.body.summary.includes('https://example.com/x'));
});
test('privacy: a placeholder dropped, duplicated or invented by the model rejects the result (original shown)', async () => {
  for (const out of ['המתקשר ביקש שיחזרו מחר', 'המתקשר [#1] [#1] ביקש', 'המתקשר [#1] ו-[#2] ביקש']) {
    const e = env(); e.w.convs[C1].analysis.transcript_summary = 'The caller dana@example.com asked to call back tomorrow.'; e.d.translate = async () => [out];
    const r = await T.historyGet(e.d, { id: C1 }); assert.strictEqual(r.body.summaryTranslated, false); assert.ok(r.body.summary.startsWith('The caller'));
  }
});
test('spend cap $0.10/day: real cost replaces the estimate; at the cap translation stops, original shown, resets next day', async () => {
  const e = env({ translate: async (t) => ({ texts: t.map(() => 'תרגום'), costUsd: 0.0004 }) }); await T.historyGet(e.d, { id: C1 });
  assert.strictEqual(e.st.v.usage.translateCostToday, 0.0004); assert.strictEqual(e.st.v.usage.translateToday, 1);
  const s = JSON.parse(JSON.stringify(e.st.v)); s.usage.translateCostToday = 0.0995; e.st.v = s;
  const r = await T.historyGet(e.d, { id: C3 }); assert.strictEqual(r.body.summaryTranslated, false); assert.strictEqual(e.st.v.usage.translateCostToday, 0.0995, 'nothing charged when refused');
  assert.strictEqual((await T.historyGet({ ...e.d, now: T0 + 86400000 }, { id: C3 })).body.summaryTranslated, true);
});
test('spend cap: when the translator reports no cost the worst-case estimate stays counted', async () => {
  const e = env(); await T.historyGet(e.d, { id: C1 }); assert.strictEqual(e.st.v.usage.translateCostToday, T.HE.estPerItemUsd);
});
test('a slow translator cannot hold the history screen: timeout, original shown, then a cool-off with no new calls', async () => {
  const e = env({ translate: () => new Promise(() => {}) }); let calls = 0; const orig = e.d.translate; e.d.translate = (x) => { calls++; return orig(x); };
  const t0 = Date.now(); const r = await T.historyGet(e.d, { id: C1 }); assert.ok(Date.now() - t0 < T.HE.timeoutMs + 3000);
  assert.strictEqual(r.status, 200); assert.strictEqual(r.body.summary, EN); assert.strictEqual(calls, 1);
  const l = await T.historyList(e.d, { agent: 'browser' }); assert.strictEqual(l.status, 200); assert.strictEqual(l.body.rows.length, 3); assert.strictEqual(calls, 1, 'cool-off: no second attempt');
  assert.strictEqual((await T.historyGet({ ...e.d, now: T0 + T.HE.coolOffMs + 1 }, { id: C1 })).status, 200); assert.strictEqual(calls, 2);
});
test('translator failure never breaks list, detail, transcript or audio-gating fields', async () => {
  const e = env({ translate: async () => { throw new Error('boom'); } });
  const l = await T.historyList(e.d, { agent: 'browser' }); assert.strictEqual(l.status, 200); assert.strictEqual(l.body.rows.length, 3); assert.ok(l.body.rows.every((r) => r.durationSec === 40 && r.status === 'done'));
  const g = await T.historyGet(e.d, { id: C1 }); assert.strictEqual(g.status, 200); assert.strictEqual(g.body.hasAudio, true); assert.strictEqual(g.body.transcript.length, 2); assert.strictEqual(g.body.summary, EN);
  assert.ok(!JSON.stringify(e.st.logs).includes('boom'), 'no error text in the log');
});

test('diagnostics: a bad answer logs a reason code and the batch size, never any text; a truncated answer still counts its real cost', async () => {
  const e = env({ translate: async () => ({ texts: null, costUsd: 0.002, why: 'length' }) }); const r = await T.historyGet(e.d, { id: C1 });
  assert.strictEqual(r.body.summary, EN); const ev = e.st.logs.find((x) => x.ev === 'tel_translate_bad'); assert.deepStrictEqual([ev.why, ev.n], ['length', 1]); assert.ok(!JSON.stringify(ev).includes('caller'));
  assert.strictEqual(e.st.v.usage.translateCostToday, 0.002, 'real cost replaces the estimate even when the answer is unusable');
  const e2 = env({ translate: async () => ({ texts: null, why: 'attacker text' }) }); await T.historyGet(e2.d, { id: C1 }); assert.strictEqual(e2.st.logs.find((x) => x.ev === 'tel_translate_bad').why, 'null', 'unknown reason codes are not logged verbatim');
});
