'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), crypto = require('node:crypto'), path = require('node:path'), fs = require('node:fs');
const TEL = require('../telephony.js'), OB = require('../phoneOutbound.js');
const SECRET = 'whsec-test-0123456789abcdef', GW = 'g'.repeat(40), OUT = 'agent_out0123456789', IN = 'agent_in00123456789', PN = 'phnum_0123456789ab';
const conv = (n) => 'conv_' + String(n).padStart(12, '0');
function world(opt = {}) {
  const w = { now: Date.parse('2026-12-27T10:00:00Z'), st: null, push: [], log: [], dialed: [], convs: {}, list: [], cfgSec: 60, on: true, out: true, tr: 0, writes: 0 };
  w.st = { calls: {}, alias: {}, messages: [], contacts: [{ number: '+972501112222', name: 'מוסך אבי', kind: 'allowed' }, { number: '+972503334444', name: 'דני כהן', kind: 'vip' }, { number: '+972505556666', name: 'דני לוי', kind: 'allowed' }, { number: '+972507778888', name: 'ספאם', kind: 'blocked' }], settings: { ownerNumber: '+972541234567', mayaNumber: '+972555171616', phoneAgentId: IN, browserAgentId: '', forwardingNumbers: [], messageNotify: 'urgent' }, dials: {}, seen: {}, usage: {}, transfers: [], ...(opt.st || {}) };
  w.api = async (u, o = {}) => {
    if (/\/convai\/agents\//.test(u)) return { ok: true, status: 200, json: async () => ({ conversation_config: { conversation: { max_duration_seconds: w.cfgSec } } }) };
    if (/outbound-call$/.test(u)) { const b = JSON.parse(o.body); w.dialed.push(b); if (w.dialThrows) throw new Error('timeout'); if (w.dialFail) return { ok: false, status: 500 }; const id = conv(w.dialed.length); return { ok: true, status: 200, json: async () => ({ success: true, conversation_id: id }) }; }
    throw new Error('unexpected ' + u);
  };
  w.d = (h = {}) => ({ headers: { 'x-mcp-token': GW, origin: 'https://x.test', host: 'x.test', ...h }, now: w.now, adapter: TEL.sipAdapter(), readGatewayToken: () => GW, readToolToken: () => 't'.repeat(40), readWebhookSecret: () => SECRET, killed: () => !w.on, outKilled: () => !w.out,
    readState: () => (w.st === null ? null : JSON.parse(JSON.stringify(w.st))), writeState: (s) => { w.writes += 1; w.st = JSON.parse(JSON.stringify(s)); }, push: async (p) => { w.push.push(p); }, log: (e) => w.log.push(e), readOutboundCfg: () => (opt.noCfg ? null : JSON.stringify({ agentId: OUT, agentPhoneNumberId: PN })), readElevenKey: () => 'k', fetch: w.api,
    historyKilled: () => false, historyDeleteOn: () => false, elFetch: async (p) => { w.gets = (w.gets || []).concat(p); if (w.down) throw new Error('down'); const m = /conversations\/(conv_\w+)$/.exec(p); if (m) return w.convs[m[1]] ? { status: 200, json: w.convs[m[1]] } : { status: 404 }; return { status: 200, json: { conversations: w.list, has_more: false } }; },
    translate: async (t) => { w.tr += 1; return w.trFail ? null : { texts: t.map(() => 'הרכב מוכן ואפשר לאסוף אותו עד חמש.'), costUsd: 0.0001 }; } });
  w.T = OB.create(TEL); w.sign = (raw, at = w.now) => { const t = Math.floor(at / 1000); return { 'elevenlabs-signature': 't=' + t + ',v0=' + crypto.createHmac('sha256', SECRET).update(t + '.' + raw).digest('hex') }; };
  w.send = (o, h) => { const raw = JSON.stringify(o); return w.T.postCall(w.d(), raw, h || w.sign(raw)); };
  w.call = async (to = '0501112222', purpose = 'לשאול אם הרכב מוכן', name) => { const r = w.T.request(w.d(), { to, purpose, name }); assert.equal(r.status, 200, JSON.stringify(r)); const c = await w.T.confirm(w.d(), { approval_id: r.body.approval_id, to: r.body.to, purpose: r.body.purpose }); return { r, c }; };
  TEL._resetHistoryMemory(); return w;
}
const talk = (id, x = {}) => ({ type: 'post_call_transcription', event_timestamp: x.ts || 1798365700, data: { agent_id: x.agent || OUT, conversation_id: id, status: 'done', transcript: x.transcript || [{ role: 'agent', message: 'שלום, כאן מאיה' }, { role: 'user', message: 'הרכב מוכן, אפשר לבוא עד חמש' }, { role: 'agent', message: 'תודה', tool_calls: [{ tool_name: 'end_call' }] }], metadata: { start_time_unix_secs: 1798365600, call_duration_secs: x.sec || 34, cost_fiat: x.cost ?? 0.06, termination_reason: x.why ?? 'end_call tool was called.', deletion_settings: x.del === undefined ? { deletion_time_unix_secs: 1798365600 + 30 * 86400 } : x.del, features_usage: x.fu || {}, phone_call: { direction: 'outbound', external_number: x.to || '+972501112222', call_sid: 'otb_1' } }, analysis: { call_successful: 'success', transcript_summary: x.sum ?? 'The garage said the car is ready.', data_collection_results: x.dc || {} } } });
const fail = (id, reason, code) => ({ type: 'call_initiation_failure', event_timestamp: 1798365610, data: { agent_id: OUT, conversation_id: id, failure_reason: reason, metadata: { type: 'sip', body: { from_number: '+972555171616', to_number: '+972501112222', sip_status_code: code, error_reason: 'x', call_sid: 's1' } } } });
const HE_DC = { goal_status: { value: 'answered' }, answer_he: { value: 'הרכב מוכן. אפשר לאסוף עד 17:00.' }, open_items_he: { value: '' } };
const tick = () => new Promise((r) => setImmediate(r));

test('language: who and why are split by rules, a missing part stays empty, and anything that is not a request is refused', () => {
  const ok = [
    ['מאיה, תתקשרי למוסך ותשאלי אם הרכב מוכן', 'מוסך', '', 'לשאול אם הרכב מוכן'], ['תתקשר למוסך ותשאל אם הרכב מוכן.', 'מוסך', '', 'לשאול אם הרכב מוכן'], ['היי מאיה, תתקשרי בבקשה לדני כהן ותגידי לו שאני מאחר', 'דני כהן', '', 'למסור שאני מאחר'],
    ['הרמס, תגיד למאיה שתתקשר למרפאה כדי לקבוע תור', 'מרפאה', '', 'לקבוע תור'], ['תתקשרי ל-050-1234567 ותבררי אם יש שולחן ל-4', '', '050-1234567', 'לברר אם יש שולחן ל-4'], ['תחייגי למספר 0501234567 לגבי ההזמנה', '', '0501234567', 'לגבי ההזמנה'], ['תתקשרי לדני כהן 052-7654321 ותמסרי שהפגישה נדחתה', 'דני כהן', '052-7654321', 'למסור שהפגישה נדחתה'],
    ['תתקשרי לפיצה בקשר למשלוח', 'פיצה', '', 'בקשר למשלוח'], ['תרימי טלפון למוסך של אבי, תשאלי מתי אפשר להגיע מחר', 'מוסך של אבי', '', 'לשאול מתי אפשר להגיע מחר'], ['תתקשרי לאליענה ותגידי מזל טוב', 'אליענה', '', 'למסור מזל טוב'], ['התקשרי אל מוסך השרון כדי לשאול כמה עולה טיפול', 'מוסך השרון', '', 'לשאול כמה עולה טיפול'],
    ['תתקשרי לאלי ותגידי שלום', 'אלי', '', 'למסור שלום'], ['תתקשרי למוסך', 'מוסך', '', ''], ['תתקשרי למוסך ותשאלי', 'מוסך', '', ''], ['תתקשרי', '', '', ''], ['תתקשרי ל +972 50 123 4567 ותשאלי אם פתוח', '', '+972 50 123 4567', 'לשאול אם פתוח']];
  for (const [t, name, number, purpose] of ok) assert.deepEqual(OB.parseRequest(t), { name, number, purpose, later: false }, t);
  for (const t of ['אל תתקשרי למוסך', 'תתקשרי אליי', 'תתקשרי אלי בערב', 'תזכירי לי להתקשר למוסך', 'תזכיר לי עוד 5 דקות בדיקת כרטיס', 'למי התקשרת?', 'איך אני מתקשר למוסך?', 'מי התקשר היום?', 'סכם לי את השיחה עם המוסך', 'התקשרות עם ספק', '', 'x'.repeat(600)]) assert.equal(OB.parseRequest(t), null, t);
  for (const t of ['מחר תתקשרי למוסך ותשאלי אם מוכן', 'תתקשרי למוסך מחר ותשאלי אם מוכן', 'תתקשרי למוסך בשעה 9 ותשאלי אם מוכן', 'בעוד שעה תתקשרי למוסך', 'תתקשרי למוסך כל יום ותשאלי אם מוכן']) { const p = OB.parseRequest(t); assert.equal(p.later, true, t); assert.equal(p.name, 'מוסך', t); }
  assert.equal(OB.parseRequest('תתקשרי למוסך ותשאלי אם אפשר להגיע מחר בשעה 9').later, false); // the time belongs to the question
});
test('parse: contacts, duplicates, blocked, unknown and non-Israeli numbers; nothing is stored and nothing is dialed', () => {
  const w = world(), p = (text) => w.T.parse(w.d(), { text }).body, n = w.writes;
  assert.deepEqual([p('תתקשרי למוסך אבי ותשאלי אם הרכב מוכן')].map((x) => [x.status, x.to, x.name, x.purpose])[0], ['ok', '+972501112222', 'מוסך אבי', 'לשאול אם הרכב מוכן']);
  assert.equal(p('תתקשרי למוסך ותשאלי אם מוכן').to, '+972501112222'); const amb = p('תתקשרי לדני ותגידי שלום'); assert.equal(amb.status, 'ambiguous'); assert.equal(amb.options.length, 2); assert.equal(amb.to, undefined);
  assert.equal(p('תתקשרי לרופא ותקבעי תור').status, 'none'); assert.equal(p('תתקשרי לספאם ותגידי די').status, 'blocked'); assert.equal(p('תתקשרי ל +1 212 555 1234 ותשאלי מה נשמע').status, 'invalid_number'); assert.equal(p('מה שלומך').status, 'unrecognized');
  assert.equal(w.T.parse(w.d({ 'x-mcp-token': 'bad' }), { text: 'תתקשרי למוסך' }).status, 401); assert.equal(w.T.parse(w.d({ origin: 'https://evil.test' }), { text: 'תתקשרי למוסך' }).status, 403);
  assert.equal(w.writes, n); assert.equal(w.dialed.length, 0);
});
test('approval: bound to number and purpose, single use, expires in 2 minutes, owner only; a double click dials once', async () => {
  const w = world(), req = (b) => w.T.request(w.d(), b);
  assert.equal(req({ to: '0501112222' }).body.error, 'purpose'); assert.equal(req({ to: '0501112222', purpose: '12345 ...' }).body.error, 'purpose'); assert.equal(req({ to: '12', purpose: 'לשאול משהו' }).body.error, 'number'); assert.equal(req({ to: '+12125551234', purpose: 'לשאול משהו' }).body.error, 'number_not_israeli'); assert.equal(req({ to: '0555171616', purpose: 'לשאול משהו' }).body.error, 'loop_dial_self'); assert.equal(req({ to: '0507778888', purpose: 'לשאול משהו' }).body.error, 'blocked_number');
  assert.equal(w.T.request(w.d({ 'x-mcp-token': 'bad' }), { to: '0501112222', purpose: 'לשאול משהו' }).status, 401); assert.equal(Object.keys(w.st.dials).length, 0);
  const r = req({ to: '050-111-2222', purpose: 'לשאול אם הרכב מוכן {{secret}}' }); assert.deepEqual([r.body.to, r.body.name, r.body.purpose, r.body.expires_in], ['+972501112222', 'מוסך אבי', 'לשאול אם הרכב מוכן secret', 120]);
  const b = { approval_id: r.body.approval_id, to: r.body.to, purpose: r.body.purpose };
  assert.equal((await w.T.confirm(w.d(), { ...b, purpose: 'לבקש כסף' })).body.error, 'purpose_mismatch'); assert.equal((await w.T.confirm(w.d(), { ...b, to: '0503334444' })).body.error, 'number_mismatch'); assert.equal((await w.T.confirm(w.d({ 'x-mcp-token': 'no' }), b)).status, 401); assert.equal(w.dialed.length, 0);
  const two = await Promise.all([w.T.confirm(w.d(), b), w.T.confirm(w.d(), b), w.T.confirm(w.d(), b)]); assert.equal(two.filter((x) => x.status === 200).length, 1); assert.equal(w.dialed.length, 1);
  assert.equal((await w.T.confirm(w.d(), b)).body.error, 'used');
  const w2 = world(), r2 = w2.T.request(w2.d(), { to: '0501112222', purpose: 'לשאול משהו' }); w2.now += 121000; assert.equal((await w2.T.confirm(w2.d(), { approval_id: r2.body.approval_id, to: r2.body.to })).body.error, 'expired'); assert.equal(w2.dialed.length, 0);
});
test('switches, limits and length: OFF, 5 a day, budget, a longer agent limit than 180 s, and an unreadable limit all refuse before dialing', async () => {
  let w = world(); w.out = false; assert.equal(w.T.request(w.d(), { to: '0501112222', purpose: 'לשאול משהו' }).body.error, 'outbound_disabled');
  for (const [sec, ok] of [[60, true], [180, true], [181, false], [300, false], [0, false], ['x', false]]) { w = world(); w.cfgSec = sec; const { c } = await w.call(); assert.equal(c.status === 200, ok, String(sec)); assert.equal(w.dialed.length, ok ? 1 : 0); if (!ok) assert.equal(c.body.error, 'duration_unverified'); }
  w = world(); for (let i = 0; i < 5; i++) { const { c } = await w.call('05012300' + String(10 + i)); assert.equal(c.status, 200); w.send(fail(c.body.call_id, 'no-answer', 480)); }
  assert.equal(w.T.request(w.d(), { to: '0501230099', purpose: 'לשאול משהו' }).body.error, 'dial_limit');
  w = world(); w.st.usage = { day: '2026-12-27', month: '2026-12', outCostMonthUsd: 9.5, costMonthUsd: 0 }; assert.equal(w.T.request(w.d(), { to: '0501112222', purpose: 'לשאול משהו' }).body.error, 'budget');
});
test('what is sent to the provider: the opening is natural with and without a name, and only the approved purpose is sent', async () => {
  const v = async (...a) => { const w = world(); await w.call(...a); return w.dialed[0]; };
  const a = await v(); assert.equal(a.to_number, '+972501112222'); assert.equal(a.telephony_call_config.ringing_timeout_secs, 35); const dv = a.conversation_initiation_client_data.dynamic_variables;
  assert.match(dv.opening_line, /הגעתי למוסך אבי\?$/); assert.equal(dv.call_purpose, 'לשאול אם הרכב מוכן'); assert.equal(dv.call_seconds, '60'); assert.deepEqual(Object.keys(dv).sort(), ['call_purpose', 'call_seconds', 'opening_line', 'recipient_name']);
  const n = (await v('0509990000')).conversation_initiation_client_data.dynamic_variables; assert.match(n.opening_line, /אפשר לדבר רגע\?$/); assert.doesNotMatch(n.opening_line, /עם \?|\{|\}/); assert.ok(n.recipient_name);
  assert.match((await v('0509990000', 'לשאול משהו', 'פיצה {{x}} רימון')).conversation_initiation_client_data.dynamic_variables.opening_line, /הגעתי לפיצה x רימון\?$/);
});
test('no answer, busy, declined, wrong number, provider refusal: each has its own result, one push, no message content, the slot and the budget are free', async () => {
  for (const [reason, code, want, he] of [['no-answer', 480, 'no_answer', 'אין מענה'], ['busy', 486, 'busy', 'תפוס'], ['unknown', 603, 'declined', 'השיחה נדחתה'], ['unknown', 404, 'wrong_number', 'מספר שגוי'], ['unknown', 484, 'wrong_number', 'מספר שגוי'], ['unknown', 403, 'failed', 'לא יצאה'], ['unknown', 503, 'failed', 'לא יצאה'], ['unknown', 0, 'unknown', 'לא ידועה']]) {
    const w = world(), { c } = await w.call(), e = fail(c.body.call_id, reason, code), r = w.send(e); await tick();
    assert.equal(r.status, 200); assert.equal(r.body.outbound, true); const x = w.st.calls[c.body.call_id]; assert.equal(x.outcome, want, reason + code); assert.equal(x.state, 'ended'); assert.equal(w.push.length, 1); assert.ok(w.push[0].body.includes(he), w.push[0].body); assert.equal(w.push[0].title, '📞 שיחה יוצאת'); assert.doesNotMatch(w.push[0].title + w.push[0].body, /רכב|\+972|0501112222/);
    assert.ok(Object.values(w.st.dials)[0].settled); w.now += 5000; w.send(e); w.send({ ...e, event_timestamp: 1798365999 }); await tick(); assert.equal(w.push.length, 1); // provider retries
    await TEL.sweep(Object.assign(w.d(), { now: w.now + 500000 })); await tick(); assert.equal(w.push.length, 1); // the old false "over the time limit" alert is gone
    assert.equal((await w.T.confirm(w.d(), { approval_id: Object.keys(w.st.dials)[0], to: '+972501112222' })).body.error, 'used'); assert.equal(w.dialed.length, 1); // never redials
  }
});
test('a real conversation: result, Hebrew summary, cost once, deletion date; push has no content; late and repeated events change nothing', async () => {
  const w = world(), { c } = await w.call(), id = c.body.call_id, e = talk(id, { dc: HE_DC }); w.now += 60000; assert.equal(w.send(e).body.outbound, true); await tick();
  const v = w.T.list(w.d()).body.calls[0]; assert.equal(v.outcome, 'completed'); assert.equal(v.outcomeText, 'הסתיימה, התקבלה תשובה'); assert.equal(v.summary, 'מה נאמר: הרכב מוכן. אפשר לאסוף עד 17:00.'); assert.equal(v.summaryReady, true); assert.equal(v.deleteAt, (1798365600 + 30 * 86400) * 1000); assert.equal(v.purpose, 'לשאול אם הרכב מוכן');
  assert.equal(w.push.length, 1); assert.doesNotMatch(w.push[0].body, /17:00|רכב/); assert.equal(w.st.usage.outCostMonthUsd, 0.06); assert.equal(w.st.messages.length, 0); // an outbound call never becomes an inbound message
  w.now += 1000; w.send(e); w.send(fail(id, 'no-answer', 480)); await tick(); assert.equal(w.push.length, 1); assert.equal(w.st.calls[id].outcome, 'completed'); assert.equal(w.st.usage.outCostMonthUsd, 0.06);
});
test('results of answered calls: voicemail, hang up, silence, time limit, wrong person, no answer to the question', () => {
  const o = (x) => { const r = OB.talkOutcome(talk(conv(1), x).data); return r.outcome + (r.goal ? ':' + r.goal : ''); }, ag = [{ role: 'agent', message: 'שלום' }];
  assert.equal(o({ transcript: [...ag, { role: 'agent', tool_calls: [{ tool_name: 'voicemail_detection' }] }] }), 'voicemail'); assert.equal(o({ transcript: ag, fu: { voicemail_detection: { enabled: true, used: true } } }), 'voicemail'); assert.equal(o({ fu: { voicemail_detection: { enabled: true, used: false } } }), 'completed');
  const said = [...ag, { role: 'user', message: 'כן?' }];
  assert.equal(o({ transcript: said, why: 'Client disconnected: 1000' }), 'hung_up'); assert.equal(o({ transcript: said, why: 'Call ended by remote party' }), 'hung_up'); assert.equal(o({ transcript: ag, why: 'Client disconnected: 1000' }), 'hung_up'); assert.equal(o({ transcript: ag }), 'no_speech'); assert.equal(o({ transcript: said, why: 'Conversation exceeded maximum duration' }), 'time_limit'); assert.equal(o({ transcript: said, why: 'max_duration_exceeded', dc: { goal_status: { value: 'partial' } } }), 'time_limit:partial');
  assert.equal(o({ dc: { reached: { value: 'wrong_person' } } }), 'wrong_number'); assert.equal(o({ dc: { goal_status: { value: 'not_answered' } } }), 'completed:not_answered'); assert.equal(o({ dc: { goal_status: { value: '__proto__' } } }), 'completed'); assert.equal(OB.talkOutcome({}).outcome, 'hung_up');
});
test('summary: never English and never invented; without Hebrew fields it is translated later with a limit on tries; secrets are masked', async () => {
  let w = world(), { c } = await w.call(), id = c.body.call_id; const sum = () => w.T.list(w.d()).body.calls[0];
  w.send(talk(id)); assert.equal(sum().summaryReady, false); assert.doesNotMatch(sum().summary, /[a-z]{4}/i); await w.T.sweep(() => w.d()); assert.equal(sum().summary, 'הרכב מוכן ואפשר לאסוף אותו עד חמש.'); assert.equal(sum().summaryReady, true); const n = w.tr; w.now += 3600000; await w.T.sweep(() => w.d()); assert.equal(w.tr, n);
  w = world(); w.trFail = true; ({ c } = await w.call()); w.send(talk(c.body.call_id)); for (let i = 0; i < 12; i++) { w.now += 700000; await w.T.sweep(() => w.d()); } assert.ok(w.tr <= 5 && w.tr >= 1, String(w.tr)); assert.equal(sum().summaryReady, false);
  w = world(); ({ c } = await w.call()); w.send(talk(c.body.call_id, { dc: { answer_he: { value: 'מספר הכרטיס 4580 4580 4580 4580 נמסר' }, open_items_he: { value: 'לתאם שעה' }, goal_status: { value: 'partial' } } })); assert.doesNotMatch(sum().summary, /4580/); assert.match(sum().summary, /מה נשאר פתוח: לתאם שעה/);
  w = world(); ({ c } = await w.call()); w.send(talk(c.body.call_id, { dc: { open_items_he: { value: 'צריך לחזור אליהם' }, goal_status: { value: 'not_answered' } } })); assert.match(sum().summary, /מה נאמר: לא התקבלה תשובה/);
  w = world(); ({ c } = await w.call()); w.send(fail(c.body.call_id, 'no-answer', 480)); assert.equal(sum().summary, 'לא התקיימה שיחה, ולכן אין תשובה.'); await w.T.sweep(() => w.d()); assert.equal(w.tr, 0);
});
test('lost webhooks: the read-only check finds the result; a late webhook does not add cost or a push; an outage ends as unknown, once', async () => {
  let w = world(), { c } = await w.call(), id = c.body.call_id; const go = async (ms) => { w.now += ms; await w.T.sweep(() => w.d()); await tick(); };
  await go(20000); assert.equal((w.gets || []).length, 0); w.convs[id] = { agent_id: OUT, status: 'initiated' }; await go(25000); assert.equal(w.st.calls[id].state, 'outbound');
  w.convs[id] = { agent_id: OUT, status: 'failed', metadata: { termination_reason: 'no-answer' } }; await go(20000); assert.equal(w.st.calls[id].outcome, 'no_answer'); assert.equal(w.push.length, 1); w.send(fail(id, 'busy', 486)); await tick(); assert.equal(w.st.calls[id].outcome, 'no_answer'); assert.equal(w.push.length, 1); const g = w.gets.length; await go(60000); assert.equal(w.gets.length, g);
  w = world(); ({ c } = await w.call()); id = c.body.call_id; const e = talk(id, { dc: HE_DC }); e.data.metadata.start_time_unix_secs = w.now / 1000; w.convs[id] = e.data; await go(45000); assert.equal(w.st.calls[id].state, 'outbound'); await go(60000); assert.equal(w.st.calls[id].outcome, 'completed'); assert.equal(w.st.usage.outCostMonthUsd, 0.06); assert.equal(w.push.length, 1); w.send(e); await tick(); assert.equal(w.st.usage.outCostMonthUsd, 0.06); assert.equal(w.push.length, 1);
  w = world(); w.down = true; ({ c } = await w.call()); id = c.body.call_id; for (let i = 0; i < 18; i++) await go(20000); assert.equal(w.st.calls[id].outcome, 'unknown'); assert.equal(w.push.length, 1); assert.ok(!Object.values(w.st.dials)[0].settled); w.send(talk(id, { dc: HE_DC })); await tick(); assert.equal(w.st.calls[id].outcome, 'completed'); assert.equal(w.push.length, 1);
});
test('provider did not answer our dial: the call is searched for, never dialed again', async () => {
  let w = world(); w.dialThrows = true; let { c } = await w.call(); assert.equal(c.body.error, 'provider_unknown'); w.list = [{ agent_id: OUT, conversation_id: conv(77), direction: 'outbound', user_phone_number: '972501112222', start_time_unix_secs: w.now / 1000 + 2 }, { agent_id: OUT, conversation_id: conv(78), direction: 'outbound', user_phone_number: '+972509999999', start_time_unix_secs: w.now / 1000 }]; w.now += 45000; await w.T.sweep(() => w.d()); assert.ok(w.st.calls[conv(77)]); assert.ok(!w.st.calls[conv(78)]); assert.equal(w.st.calls[conv(77)].reason, 'לשאול אם הרכב מוכן'); w.send(talk(conv(77), { dc: HE_DC })); await tick(); assert.equal(w.push.length, 1); assert.equal(w.dialed.length, 1);
  w = world(); w.dialThrows = true; await w.call(); for (let i = 0; i < 20; i++) { w.now += 20000; await w.T.sweep(() => w.d()); } await tick(); assert.equal(w.push.length, 1); assert.match(w.push[0].body, /לא ברור אם השיחה יצאה/); assert.equal(w.dialed.length, 1);
});
test('a failure event that is faster than our own request, and a conversation of this agent that we do not know', async () => {
  const w = world(); w.send(fail(conv(1), 'busy', 486)); await tick(); assert.equal(w.push.length, 1); const { c } = await w.call(); assert.equal(c.body.call_id, conv(1)); w.convs[conv(1)] = { agent_id: OUT, status: 'failed', metadata: { termination_reason: 'busy' } }; w.now += 45000; await w.T.sweep(() => w.d()); await tick(); assert.equal(w.st.calls[conv(1)].outcome, 'busy'); assert.equal(w.push.length, 1);
});
test('security of the webhook: bad, old or missing signatures change nothing', async () => {
  const w = world(), { c } = await w.call(), before = JSON.stringify(w.st.calls);
  for (const e of [fail(c.body.call_id, 'busy', 486), talk(c.body.call_id)]) { const raw = JSON.stringify(e); for (const h of [{}, { 'elevenlabs-signature': 't=1,v0=aa' }, { ...w.sign(raw + ' ') }, w.sign(raw, w.now - 3600000)]) assert.equal(w.T.postCall(w.d(), raw, h).status, 401); } await tick();
  assert.equal(JSON.stringify(w.st.calls), before); assert.equal(w.push.filter((p) => String(p.tag).startsWith('tel-out')).length, 0); // the existing alert about repeated bad signatures still works
});
test('inbound is untouched: every event that is not ours returns null, also with broken input, and without configuration nothing runs', async () => {
  const w = world(); w.st.calls.in1 = { id: 'in1', from: '+972541112233', kind: 'unknown', state: 'screening', startedAt: w.now, transfers: 0 }; const b = JSON.stringify(w.st);
  for (const raw of [JSON.stringify(talk(conv(5), { agent: IN })), JSON.stringify(talk(conv(6), { agent: 'agent_other123456' })), '{', 'null', '[]', '""', '{"data":null}', JSON.stringify({ ...fail(conv(5), 'busy', 486), data: { ...fail(conv(5), 'busy', 486).data, agent_id: IN } })]) assert.equal(w.T.postCall(w.d(), raw, w.sign(raw)), null, raw.slice(0, 40));
  w.now += 900000; await w.T.sweep(() => w.d()); assert.equal(JSON.stringify(w.st), b); assert.equal(w.push.length, 0);
  const z = world({ noCfg: true }), raw = JSON.stringify(talk(conv(1))); assert.equal(z.T.postCall(z.d(), raw, z.sign(raw)), null); await z.T.sweep(() => z.d()); assert.equal(z.writes, 0);
});
test('history: the outbound agent only, results of local calls merged, no-answer calls are listed too, and the stored settings do not change', async () => {
  const w = world(), a = await w.call(); w.send(talk(a.c.body.call_id, { dc: HE_DC })); const b = await w.call('0509990000', 'לשאול אם פתוח'); w.send(fail(b.c.body.call_id, 'no-answer', 480)); w.now += 1000;
  w.list = [{ agent_id: OUT, conversation_id: a.c.body.call_id, call_summary_title: 'Car ready', start_time_unix_secs: 1798365600, call_duration_secs: 34, conversation_initiation_source: 'sip_trunk', status: 'done' }, { agent_id: OUT, conversation_id: conv(99), call_summary_title: 'Droppy issue', start_time_unix_secs: 1796808988, call_duration_secs: 34, status: 'done' }]; w.convs[a.c.body.call_id] = { ...talk(a.c.body.call_id).data, has_audio: true };
  const l = (await w.T.history(w.d(), 'list', {})).body; assert.ok(w.gets.every((p) => !p.includes(IN))); assert.equal(l.rows.length, 3); assert.equal(l.rows.find((x) => x.id === a.c.body.call_id).call.purpose, 'לשאול אם הרכב מוכן'); assert.equal(l.rows.find((x) => x.call && x.call.outcome === 'no_answer').call.outcomeText, 'אין מענה'); assert.equal(l.rows.find((x) => x.id === conv(99)).call, null);
  const g = (await w.T.history(w.d(), 'get', { id: a.c.body.call_id })).body; assert.match(g.summary, /17:00/); assert.equal(g.agent, 'outbound'); assert.equal(g.transcript.length, 3); assert.equal(w.st.settings.phoneAgentId, IN); assert.equal((await w.T.history(w.d({ 'x-mcp-token': 'x' }), 'list', {})).status, 401);
  assert.equal((await w.T.history(w.d(), 'delete', { id: a.c.body.call_id })).body.dryRun, true); assert.equal((await TEL.historyList(w.d(), { agent: 'phone' })).status, 200); assert.ok(w.gets.at(-1).includes(IN)); // the inbound list still reads the inbound agent
});
test('first run on existing data: old calls and old dials cause no notification and no provider call', async () => {
  const old = Date.parse('2026-12-09T09:36:00Z'), w = world({ st: { calls: { [conv(7)]: { id: conv(7), to: '+972501112222', kind: 'outbound', state: 'ended', startedAt: old, durationSec: 34, summary: 'Old summary in English', reason: 'בדיקה' } }, dials: { d1: { id: 'd1', to: '+972501112222', toHash: 'x', state: 'unknown', dialedAt: old, createdAt: old, expiresAt: old } } } });
  for (let i = 0; i < 5; i++) { w.now += 20000; await w.T.sweep(() => w.d()); } await tick(); assert.equal(w.push.length, 0); assert.equal((w.gets || []).length, 0); assert.equal(w.tr, 0); assert.equal(w.writes, 0);
  const v = w.T.list(w.d()).body.calls[0]; assert.equal(v.outcomeText, 'הסתיימה'); assert.equal(v.outcome, ''); assert.equal(v.active, false);
});
test('lock screen: whatever the call holds, the notification is one of the fixed texts', async () => {
  const fixed = new Set(), secret = ['מוסך אבי', 'רותם', 'סוד', '0509990000', '509990000', '0000', '1112', '17:00', 'רכב', 'conv_', '+972'];
  const check = (w) => { for (const p of w.push) { assert.deepEqual(Object.keys(p).sort(), ['body', 'source', 'tag', 'title', 'url']); assert.equal(p.url, '/telephony'); assert.match(p.tag, /^tel-out-[0-9a-f]{24}$/); const { tag, ...rest } = p; for (const x of secret) assert.ok(!JSON.stringify(rest).includes(x), x + ' in ' + p.body); fixed.add(p.title + '|' + p.body); } };
  const cases = [(id) => talk(id, { dc: HE_DC }), (id) => talk(id, { dc: { goal_status: { value: 'סוד' }, answer_he: { value: 'סוד' } }, sum: 'סוד' }), (id) => talk(id, { why: 'סוד 0509990000' }), (id) => fail(id, 'סוד', 480), (id) => fail(id, 'busy', 486)];
  for (const to of ['0501112222', '0509990000']) for (const e of cases) { const w = world(), { c } = await w.call(to, 'סוד גדול', 'רותם'); w.send(e(c.body.call_id)); await tick(); assert.equal(w.push.length, 1); check(w); }
  const w = world(); w.dialThrows = true; await w.call('0509990000', 'סוד גדול', 'רותם'); for (let i = 0; i < 20; i++) { w.now += 20000; await w.T.sweep(() => w.d()); } await tick(); assert.equal(w.push.length, 1); check(w);
  assert.ok(fixed.size >= 4);
});
test('30 days: calls, transcripts and notification markers disappear from the server', async () => {
  const w = world(), { c } = await w.call(); w.send(talk(c.body.call_id, { dc: HE_DC })); w.now += 29 * 86400000; assert.equal(w.T.list(w.d()).body.calls.length, 1); w.now += 2 * 86400000; assert.equal(w.T.list(w.d()).body.calls.length, 0); assert.ok(!JSON.stringify(w.st.calls).includes('רכב')); w.send(fail(conv(3), 'busy', 486)); assert.equal(Object.keys(w.st.outNotified).length, 1);
});
test('server patch: only the planned lines change, it can be undone exactly, and it refuses a different file', () => {
  const f = path.join(__dirname, '..', 'phone_outbound_stage', 'patch_server.js'), P = require(f), base = P.EDITS.map(([a]) => 'x\n' + a + '\n').join('');
  const r = P.patch(base); assert.ok(r.out); assert.equal(P.unpatch(r.out), base); assert.deepEqual(P.patch(r.out), { already: true }); assert.throws(() => P.patch(base + P.EDITS[0][0]), /anchor found 2/); assert.throws(() => P.patch('nothing'), /anchor found 0/);
  const src = fs.readFileSync(path.join(__dirname, '..', 'phoneOutbound.js'), 'utf8'); assert.equal((src.match(/dialConfirm\(/g) || []).length, 1); assert.doesNotMatch(src, /setInterval|setTimeout/); // nothing in the module can place a call by itself
});
