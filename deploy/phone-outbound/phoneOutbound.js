'use strict';
// Maya's outbound calls: everything around the existing owner-approved dialing (telephony.js v3.9), which is used as it is and not changed.
//  - outcome of every call: finished, no answer, busy, declined, voicemail, the other side hung up, time limit, wrong number, not placed, unknown
//  - three independent sources, so a lost webhook never leaves a call "dialing": the transcript webhook, the failure webhook, and a read-only status check
//  - ONE notification per call, with the result only: no name, number, purpose or summary (it can appear on a locked screen). Everything else is on the site
//  - natural-language requests are split by fixed rules (no AI, no cost). Nothing in this file places a call: only TEL.dialConfirm does, after the owner's approval
// Inbound calls: postCall() returns null for every event that is not certainly an outbound one, and the caller then runs the unchanged inbound code.
const crypto = require('crypto');

const LIM = Object.freeze({ maxSec: 180, ringSec: 35, checkAfterMs: 40000, webhookGraceMs: 60000, giveUpMs: 330000, lostDialMs: 180000, purposeMin: 3, purposeMax: 300, nameMax: 40, heTries: 5, heEveryMs: 600000, keepMs: 30 * 86400000 });
const TEXT = Object.freeze({ completed: 'הסתיימה', no_answer: 'אין מענה', busy: 'תפוס', declined: 'השיחה נדחתה', voicemail: 'ענה תא קולי', no_speech: 'ענו, אבל לא דיברו', hung_up: 'הצד השני ניתק', time_limit: 'נגמר הזמן שהוקצב', wrong_number: 'מספר שגוי או לא האדם הנכון', failed: 'השיחה לא יצאה', unknown: 'התוצאה לא ידועה' });
const PUSH_TITLE = '📞 שיחה יוצאת'; // a notification can appear on a locked screen: fixed texts only, never a name, a number, the purpose or the summary
const GOAL = Object.freeze({ answered: 'התקבלה תשובה', partial: 'התקבלה תשובה חלקית', not_answered: 'לא התקבלה תשובה' });
const TALKED = ['completed', 'hung_up', 'time_limit', 'wrong_number'];
const out = (status, body) => ({ status, body });
const sha = (x) => crypto.createHash('sha256').update(String(x)).digest('hex');
const CONV = /^conv_[A-Za-z0-9]{8,64}$/;
const IL = /^\+972(?:5\d{8}|7\d{8}|[23489]\d{7})$/; // Israeli mobile, 07x and geographic numbers of the exact length; everything else is refused before dialing
const clean = (x, n) => String(x == null ? '' : x).normalize('NFC').replace(/[{}<>\u0000-\u001f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const say = (d, ev) => { try { d.log && d.log(ev); } catch { /* never breaks a call */ } };

// ---------- natural language: "מאיה, תתקשרי למוסך ותשאלי אם הרכב מוכן" -> who + why ----------
const H = 'א-ת';
const NOT_LETTER = '(?![' + H + '])';
const LEAD = new RegExp('^(?:(?:היי|הי|שלום|הרמס|מאיה|בבקשה|אנא|תודה|אז|טוב|אוקיי)' + NOT_LETTER + '[\\s,،!.:-]*|(?:אני\\s+(?:רוצה|צריך|מבקש)|תגידי?\\s+ל?מאיה|תבקשי?\\s+ממאיה)\\s+(?:ש(?=(?:מאיה\\s+)?ת))?)+', 'u');
const VERB = '(?:תתקשרי|תתקשר|התקשרי|התקשר|תחייגי|תחייג|חייגי|חייג|תצלצלי|תצלצל|צלצלי|צלצל|(?:תרימי|תרים|הרימי|הרם)\\s+(?:טלפון|צלצול)|(?:תעשי|תעשה)\\s+(?:טלפון|שיחה))';
const START = new RegExp('^' + VERB + NOT_LETTER + '[\\s,]*(?:(?:בבקשה|נא)(?=\\s)[\\s,]*)?', 'u');
// what the owner wants from the call. The verb is turned into an infinitive; the rest of his words are kept as they are.
const ASK = [['לשאול', 'תשאלי|תשאל|שאלי|שאל|לשאול'], ['לברר', 'תבררי|תברר|בררי|ברר|לברר'], ['לבדוק', 'תבדקי|תבדוק|בדקי|בדוק|לבדוק'], ['למסור', 'תמסרי|תמסור|מסרי|מסור|למסור|תגידי|תגיד|להגיד|תאמרי|תאמר|לומר|תודיעי|תודיע|להודיע'], ['לבקש', 'תבקשי|תבקש|בקשי|בקש|לבקש'], ['לקבוע', 'תקבעי|תקבע|קבעי|לקבוע'], ['להזמין', 'תזמיני|תזמין|הזמיני|להזמין'], ['לבטל', 'תבטלי|תבטל|בטלי|לבטל'], ['לאשר', 'תאשרי|תאשר|אשרי|לאשר'], ['להזכיר', 'תזכירי|תזכיר|להזכיר']];
const ASK_ALL = ASK.map(([, v]) => v).join('|');
const CUT = new RegExp('(?:^|[\\s,]+)(?:(?:ו|כדי\\s+|בשביל\\s+|על\\s+מנת\\s+)?(' + ASK_ALL + ')' + NOT_LETTER + '|(לגבי|בקשר\\s+ל|בנוגע\\s+ל|בעניין)' + '(?=\\s|[' + H + ']))', 'u');
const LATER = new RegExp('(?:^|[\\s,])(?:מחר|מחרתיים|הערב|הלילה|אחר\\s*כך|יותר\\s+מאוחר|בעוד|עוד\\s+(?:\\d+|שעה|שעתיים|חצי|מעט|כמה)|כל\\s+(?:יום|שבוע|בוקר|ערב|שעה|חודש)|ביום\\s|בשעה|ב-?\\d{1,2}:\\d{2}|אחרי\\s+ה|לפני\\s+ה)', 'u');
const SELF = /^(?:אליי?|לי)(?=\s|$)/u;
const PHONE = /\+?\d[\d\s\-().]{6,}\d/;
/** null = not a request to place a call. Otherwise { name, number, purpose, later }: an empty field is something the owner has to fill in, never a guess. */
function parseRequest(text) {
  let t = String(text || '').normalize('NFC').replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim();
  if (!t || t.length > 500) return null;
  t = t.replace(LEAD, '').trim(); let early = false;
  const e = /^(מחר|מחרתיים|הערב|בעוד\s+\S+(?:\s+(?:דקות|שעות|ימים))?|עוד\s+\S+(?:\s+(?:דקות|שעות))?|כל\s+\S+)[\s,]+/u.exec(t); if (e && START.test(t.slice(e[0].length))) { early = true; t = t.slice(e[0].length); }
  if (!START.test(t)) return null; // also "אל תתקשרי", "תזכירי לי להתקשר" and questions about past calls
  if (/\?\s*$/.test(t) && /(?:^|\s)(?:מתי|למי|למה|כמה)(?=\s)/u.test(t.split(CUT)[0] || '')) return null;
  let rest = t.replace(START, '').replace(/[\s,.!]*(?:בבקשה|תודה)?[\s.!]*$/u, '').trim();
  let who = rest, purpose = '';
  const m = CUT.exec(rest);
  if (m) {
    who = rest.slice(0, m.index); const tail = rest.slice(m.index + m[0].length).trim();
    if (m[1]) { const inf = ASK.find(([, v]) => new RegExp('^(?:' + v + ')$', 'u').test(m[1]))[0]; purpose = (inf + ' ' + tail.replace(/^(?:אות[וםןה]|ל(?:הם|הן|ו|ה))(?=\s)\s*/u, '')).trim(); if (!tail) purpose = ''; }
    else purpose = tail ? (m[2].replace(/\s+ל$/u, ' ל') + (/ל$/u.test(m[2]) ? '' : ' ') + tail).trim() : '';
  }
  who = who.replace(/^[\s,]+|[\s,]+$/g, ''); if (SELF.test(who)) return null; // calling the owner himself is not this feature ("לאלי" is a person)
  const later = early || LATER.test(' ' + who + ' '); if (later) who = who.split(LATER)[0].trim();
  let number = ''; const n = PHONE.exec(who); if (n) { number = n[0].trim(); who = (who.slice(0, n.index) + ' ' + who.slice(n.index + n[0].length)).replace(/(?:^|\s)(?:ב|ל|אל)?-?\s*(?:מספר|טלפון|נייד)?\s*:?\s*$/u, ' ').replace(/(?:^|\s)(?:ל|אל|ב|במספר|למספר|מספר)-?(?=\s|$)/gu, ' ').trim(); }
  who = who.replace(/^אל\s+/u, '').replace(/^ל-?(?=\S)/u, '').replace(/^(?:מספר)(?=\s|$)/u, '').replace(/^[\s,-]+|[\s,-]+$/g, '').trim();
  return { name: clean(who, 80), number, purpose: clean(purpose, LIM.purposeMax), later };
}

// ---------- what happened in the call ----------
const SIP = { 404: 'wrong_number', 410: 'wrong_number', 484: 'wrong_number', 604: 'wrong_number', 486: 'busy', 600: 'busy', 408: 'no_answer', 480: 'no_answer', 487: 'no_answer', 603: 'declined', 607: 'declined', 608: 'declined' };
function failureOutcome(reason, code) {
  const r = String(reason || '').toLowerCase().replace(/[_\s]+/g, '-');
  if (/busy/.test(r)) return 'busy'; if (/no-?answer|not-answered/.test(r)) return SIP[code] === 'declined' ? 'declined' : 'no_answer'; if (/declin|reject/.test(r)) return 'declined';
  return SIP[Number(code)] || (Number(code) >= 400 ? 'failed' : 'unknown');
}
const dcOf = (data, k) => { const r = data && data.analysis && data.analysis.data_collection_results && data.analysis.data_collection_results[k], v = r && typeof r === 'object' ? r.value : r; return v == null ? '' : String(v).trim(); };
function talkOutcome(data) {
  const md = (data && data.metadata) || {}, tr = Array.isArray(data && data.transcript) ? data.transcript : [], reason = String(md.termination_reason || '').toLowerCase();
  const spoke = tr.some((t) => t && t.role === 'user' && String(t.message || '').trim()), tool = (n) => tr.some((t) => t && [].concat(t.tool_calls || [], t.tool_results || []).some((c) => c && c.tool_name === n));
  const goal = Object.prototype.hasOwnProperty.call(GOAL, dcOf(data, 'goal_status')) ? dcOf(data, 'goal_status') : '';
  const limit = /max(?:imum)?[\s_-]*(?:conversation|call)?[\s_-]*duration|duration.*(?:exceed|limit)|time[\s_-]*limit/.test(reason);
  if (tool('voicemail_detection') || (((md.features_usage || {}).voicemail_detection) || {}).used === true || /voicemail/.test(reason)) return { outcome: 'voicemail', goal: '' };
  if (!spoke) return { outcome: limit || /end_call|silence/.test(reason) ? 'no_speech' : 'hung_up', goal: '' };
  if (dcOf(data, 'reached') === 'wrong_person') return { outcome: 'wrong_number', goal: '' };
  if (limit) return { outcome: 'time_limit', goal };
  if (/end_call/.test(reason) || tool('end_call')) return { outcome: 'completed', goal };
  if (/disconnect|hang|hung|remote|client|user|bye/.test(reason)) return { outcome: 'hung_up', goal };
  return { outcome: 'completed', goal };
}
const outcomeText = (c) => (TEXT[c.outcome] || TEXT.unknown) + (GOAL[c.goal] && TALKED.includes(c.outcome) ? ', ' + GOAL[c.goal] : '');

function create(TEL) {
  const outAgent = (d) => { const c = TEL.outCfg(d); return c ? c.agentId : ''; };
  const read = (d) => { const s = d.readState(); return s && typeof s === 'object' && !Array.isArray(s) && s.calls ? s : null; };
  const find = (s, id) => (id ? s.calls[id] || (s.alias && s.calls[s.alias[id]]) || Object.values(s.calls).find((c) => c.conversationId === id) || null : null);
  const gate = (d) => { const g = TEL.dialResolve(d, { number: '1' }); return g.status === 200 ? null : g; }; // the owner check of telephony.js (gateway secret + same origin)
  const heb = (t) => !!t && TEL.hebRatio(t) >= 0.5;

  // One notification per call. The marker is written BEFORE sending and lives outside the call record, so a restart or a late event cannot repeat it.
  function notify(d, s, key, body) {
    if (!s.outNotified || typeof s.outNotified !== 'object') s.outNotified = {};
    for (const [k, t] of Object.entries(s.outNotified)) if (d.now - t > LIM.keepMs) delete s.outNotified[k];
    const k = sha(key).slice(0, 24); if (s.outNotified[k]) return false;
    s.outNotified[k] = d.now; d.writeState(s);
    Promise.resolve().then(() => d.push({ title: PUSH_TITLE, body: body + ' הפרטים באתר.', url: '/telephony', tag: 'tel-out-' + k, source: 'telephony' })).catch(() => say(d, { ev: 'out_push_failed' }));
    return true;
  }
  function finish(d, s, c, res, src) {
    const first = !c.outcome;
    c.outcome = res.outcome; c.goal = res.goal || ''; c.outcomeSrc = src; c.outcomeAt = c.outcomeAt || d.now;
    c.state = 'ended'; c.endedAt = c.endedAt || d.now;
    for (const a of Object.values(s.dials || {})) if (a.callId && (a.callId === c.id || a.callId === c.conversationId)) if (src !== 'timeout') a.settled = true; // the budget reservation ends with a known result; the 10-minute guard against a second dial stays
    d.writeState(s); if (first) say(d, { ev: 'out_result', outcome: c.outcome, src });
    notify(d, s, c.conversationId || c.id, outcomeText(c) + '.');
  }
  // The Hebrew summary comes from fields that the agent's own analysis fills in Hebrew. Otherwise the general summary is translated (existing daily cap).
  function fields(c, data) {
    const answer = TEL.maskText(clean(dcOf(data, 'answer_he'), 800)), open = TEL.maskText(clean(dcOf(data, 'open_items_he'), 500));
    if (heb(answer)) c.answerHe = answer; else delete c.answerHe;
    if (heb(open)) c.openHe = open; else delete c.openHe;
    const del = Number((((data.metadata || {}).deletion_settings) || {}).deletion_time_unix_secs); if (del > 0) c.deleteAt = del * 1000;
  }
  function summaryOf(c) {
    if (!c.outcome) return { text: '', ready: false };
    if (!TALKED.includes(c.outcome)) return { text: 'לא התקיימה שיחה, ולכן אין תשובה.', ready: true };
    if (c.answerHe || c.openHe) return { text: (c.answerHe ? 'מה נאמר: ' + c.answerHe : 'מה נאמר: לא התקבלה תשובה.') + (c.openHe ? '\nמה נשאר פתוח: ' + c.openHe : ''), ready: true };
    if (heb(c.summaryHe)) return { text: c.summaryHe, ready: true };
    if (heb(c.summary)) return { text: c.summary, ready: true };
    return { text: 'הסיכום בעברית עוד לא מוכן. התמלול המלא זמין כאן.', ready: false };
  }
  async function translate(d) {
    let s = read(d); if (!s) return;
    const c = Object.values(s.calls).find((x) => x.kind === 'outbound' && x.outcome && TALKED.includes(x.outcome) && x.summary && !summaryOf(x).ready && (x.heTries || 0) < LIM.heTries && d.now - (x.heAt || 0) >= LIM.heEveryMs);
    if (!c) return;
    c.heTries = (c.heTries || 0) + 1; c.heAt = d.now; d.writeState(s);
    const src = c.summary, t = (await TEL.toHebrew(d, [src])).get(src); if (!heb(t)) return;
    s = read(d); const c2 = s && s.calls[c.id]; if (c2 && c2.summary === src) { c2.summaryHe = t; d.writeState(s); }
  }

  // ---------- webhook ----------
  function verify(d, raw, header) { // the same check as telephony.js; a bad signature is handed to it, so its counters and alerts keep working
    let secret = ''; try { secret = String(d.readWebhookSecret() || '').trim(); } catch { secret = ''; } if (secret.length < 16) return '';
    const p = Object.fromEntries(String(header || '').split(',').map((x) => x.trim().split('=')).filter((x) => x.length === 2)), t = Number(p.t);
    if (!Number.isFinite(t) || !p.v0 || Math.abs(d.now / 1000 - t) > TEL.LIMITS.webhookSkewSec) return '';
    const a = Buffer.from(String(p.v0)), b = Buffer.from(crypto.createHmac('sha256', secret).update(t + '.' + raw).digest('hex'));
    return a.length === b.length && crypto.timingSafeEqual(a, b) ? 'el:' + p.v0 : '';
  }
  /** Returns null when the event is not an outbound one: the caller then runs the unchanged inbound handler. */
  function postCall(d, raw, headers) {
    let j = null, data = null, mine = false;
    try {
      j = JSON.parse(raw); data = (j && j.data) || {}; const agent = outAgent(d), s = agent ? read(d) : null;
      const phone = ((data.metadata || {}).phone_call) || {}, known = s && (find(s, String(phone.call_sid || '')) || find(s, String(data.conversation_id || '')));
      mine = !!agent && (known ? known.kind === 'outbound' : String(data.agent_id || '') === agent);
    } catch { return null; }
    if (!mine) return null;
    if (j.type === 'call_initiation_failure') return failure(d, raw, headers, data);
    const r = TEL.postCall(d, raw, headers); // signature, replay, cost, transcript and masking: the existing code
    const done = { status: r.status, body: { ...r.body, outbound: true } };
    if (r.status !== 200 || !r.body.ok || r.body.duplicate || r.body.ignored || r.body.stale) return done;
    try { const s = read(d), c = s && (find(s, String((((data.metadata || {}).phone_call) || {}).call_sid || '')) || find(s, String(data.conversation_id || ''))); if (c && c.kind === 'outbound') { fields(c, data); finish(d, s, c, talkOutcome(data), 'transcript'); } }
    catch (e) { say(d, { ev: 'out_post_error', code: String((e && e.code) || 'error') }); }
    return done;
  }
  function failure(d, raw, headers, data) {
    const key = verify(d, raw, (headers || {})['elevenlabs-signature']); if (!key) { const r = TEL.postCall(d, raw, headers); return r.status === 200 ? out(401, { error: 'bad_signature', outbound: true }) : { status: r.status, body: { ...r.body, outbound: true } }; }
    const s = read(d); if (!s) return out(200, { ok: true, ignored: true, outbound: true });
    if (s.seen && s.seen[key]) return out(200, { ok: true, duplicate: true, outbound: true });
    (s.seen = s.seen || {})[key] = d.now;
    const b = ((data.metadata || {}).body) || {}, id = String(data.conversation_id || ''); let c = find(s, id) || find(s, String(b.call_sid || ''));
    if (!c && CONV.test(id)) c = s.calls[id] = { id, to: TEL.e164(b.to_number), from: TEL.e164(b.from_number), kind: 'outbound', startedAt: d.now, transfers: 0, state: 'outbound' }; // the event can be faster than our own request
    if (!c) { d.writeState(s); return out(200, { ok: true, ignored: true, outbound: true }); }
    if (c.outcome && c.outcomeSrc !== 'timeout') { d.writeState(s); return out(200, { ok: true, duplicate: true, outbound: true }); }
    if (CONV.test(id)) c.conversationId = id; c.sipCode = Number(b.sip_status_code) || 0;
    finish(d, s, c, { outcome: failureOutcome(data.failure_reason, c.sipCode) }, 'failure');
    return out(200, { ok: true, outbound: true });
  }

  // ---------- read-only status check: works without any webhook ----------
  async function lookup(d, p) { try { const r = await d.elFetch(p, { method: 'GET' }); return r && r.status === 200 && r.json ? r.json : null; } catch { return null; } }
  function fromStatus(d, s, c, j) { // the same result as the webhook would have given
    const md = j.metadata || {}, st = String(j.status || ''), pc = md.phone_call || {};
    if (st === 'failed') { const e = md.error || {}; finish(d, s, c, { outcome: failureOutcome([pc.call_result, e.reason, md.termination_reason].filter(Boolean).join(' '), Number(pc.sip_status_code || e.code) || 0) }, 'status'); return true; }
    if (st !== 'done') return false;
    const startMs = (Number(md.start_time_unix_secs) || 0) * 1000 || c.startedAt; if (d.now - startMs - (Number(md.call_duration_secs) || 0) * 1000 < LIM.webhookGraceMs) return false; // the webhook goes first
    if (/no[-_ ]?answer|busy|declin/i.test(String(pc.call_result || ''))) { finish(d, s, c, { outcome: failureOutcome(pc.call_result, 0) }, 'status'); return true; }
    const cost = Math.max(0, Number(md.cost_fiat) || 0), delta = cost - (c.postCallCostAdded || 0);
    c.durationSec = Number(md.call_duration_secs) || 0; c.costUsd = cost; c.postCallCostAdded = cost; c.postCallAt = c.postCallAt || d.now; // a late webhook then corrects by the difference only
    if (s.usage) { s.usage.costMonthUsd = Math.max(0, (s.usage.costMonthUsd || 0) + delta); s.usage.outCostMonthUsd = Math.max(0, (s.usage.outCostMonthUsd || 0) + delta); }
    c.summary = TEL.maskText(String((j.analysis && j.analysis.transcript_summary) || '').slice(0, 2000));
    c.transcript = TEL.maskTurns((Array.isArray(j.transcript) ? j.transcript : []).slice(0, 200).map((t) => ({ role: t.role === 'agent' ? 'agent' : 'user', text: String(t.message || '').slice(0, 1000) })));
    fields(c, j); finish(d, s, c, talkOutcome(j), 'status'); return true;
  }
  let sweeping = false;
  async function sweep(makeDeps) {
    if (sweeping) return; sweeping = true;
    try {
      let d = makeDeps(); const agent = outAgent(d); let s = agent ? read(d) : null; if (!s) return;
      const open = Object.values(s.calls).filter((c) => c.kind === 'outbound' && !['ended', 'rejected'].includes(c.state) && d.now - c.startedAt >= LIM.checkAfterMs).slice(0, 3);
      for (const { id } of open) {
        const cid = s.calls[id] && (s.calls[id].conversationId || id), j = CONV.test(cid) ? await lookup(d, '/v1/convai/conversations/' + cid) : null;
        d = makeDeps(); s = read(d); const c = s && s.calls[id]; if (!c || ['ended', 'rejected'].includes(c.state)) continue; // a webhook came meanwhile
        if (j && String(j.agent_id || '') === agent) { c.conversationId = cid; if (fromStatus(d, s, c, j)) continue; if (j.status === 'in-progress') continue; }
        if (d.now - c.startedAt >= LIM.giveUpMs) finish(d, s, c, { outcome: 'unknown' }, 'timeout');
      }
      // A dial whose answer from the provider was lost: look for the call, never dial again.
      const lost = Object.values(s.dials || {}).find((a) => a.state === 'unknown' && !a.callId && !a.lostAt && d.now - (a.dialedAt || 0) >= LIM.checkAfterMs && d.now - (a.dialedAt || 0) < 3600000);
      if (lost) {
        const j = await lookup(d, '/v1/convai/conversations?agent_id=' + agent + '&page_size=10&call_start_after_unix=' + Math.floor(lost.dialedAt / 1000 - 10));
        d = makeDeps(); s = read(d); const a = s && (s.dials || {})[lost.id];
        if (a && a.state === 'unknown') {
          const hit = ((j && j.conversations) || []).find((x) => x && x.agent_id === agent && x.direction === 'outbound' && CONV.test(String(x.conversation_id)) && TEL.e164(String(x.user_phone_number || '').replace(/^(?=\d)/, '+')) === a.to && Math.abs(x.start_time_unix_secs * 1000 - a.dialedAt) < 120000 && !s.calls[x.conversation_id]);
          if (hit) { a.state = 'placed'; a.callId = hit.conversation_id; s.calls[hit.conversation_id] = { id: hit.conversation_id, conversationId: hit.conversation_id, to: a.to, from: (s.settings || {}).mayaNumber || '', kind: 'outbound', contactName: a.name || '', state: 'outbound', startedAt: a.dialedAt, transfers: 0, reason: a.purpose }; d.writeState(s); }
          else if (d.now - a.dialedAt >= LIM.lostDialMs) { a.lostAt = d.now; notify(d, s, 'dial:' + a.id, 'לא ברור אם השיחה יצאה. לא מחייגים שוב לבד.'); }
        }
      }
      await translate(makeDeps());
    } catch (e) { try { say(makeDeps(), { ev: 'out_sweep_error', code: String((e && e.code) || 'error') }); } catch { /* next round */ } } finally { sweeping = false; }
  }

  // ---------- request and approval ----------
  /** Text -> who and why. Read-only: nothing is stored and nothing is dialed. */
  function parse(d, body) {
    const g = gate(d); if (g) return g;
    const p = parseRequest(body && body.text); if (!p) return out(200, { status: 'unrecognized' });
    const base = { purpose: p.purpose, later: p.later, name: p.name }, r = p.number ? TEL.dialResolve(d, { number: p.number }).body : p.name ? TEL.dialResolve(d, { name: p.name }).body : { status: 'none' };
    if (r.status === 'number' || r.status === 'ok') return IL.test(r.to) ? out(200, { ...base, status: 'ok', to: r.to, name: r.name || p.name, known: !!r.known }) : out(200, { ...base, status: 'invalid_number' });
    if (r.status === 'ambiguous') return out(200, { ...base, status: 'ambiguous', options: r.options.filter((o) => IL.test(o.to)) });
    return out(200, { ...base, status: ['blocked', 'invalid_number'].includes(r.status) ? r.status : 'none' });
  }
  /** Creates the single-use approval. It is bound to the number AND to the purpose as they are stored here; the card shows exactly these. */
  function request(d, body) {
    const g = gate(d); if (g) return g;
    if (d.killed() || !d.outKilled || d.outKilled()) return TEL.dialRequest(d, body || {}); // switched off: the existing refusal, before anything else
    const to = TEL.e164(body && body.to); if (!to) return out(400, { error: 'number' }); if (!IL.test(to)) return out(400, { error: 'number_not_israeli' });
    const purpose = clean(body && body.purpose, LIM.purposeMax); if (purpose.replace(/[^\p{L}]/gu, '').length < LIM.purposeMin) return out(400, { error: 'purpose' });
    const r = TEL.dialRequest(d, { to, purpose }); if (r.status !== 200) return r;
    const s = read(d), a = s.dials[r.body.approval_id]; if (!a.name) { const n = TEL.maskText(clean(body && body.name, LIM.nameMax)); if (/\p{L}/u.test(n)) { a.name = n; d.writeState(s); } }
    return out(200, { ...r.body, name: a.name, purpose: a.purpose });
  }
  function opening(name) { return 'שלום, כאן מאיה, עוזרת בינה מלאכותית של מיכאל. אני מתקשרת לבקשתו. ' + (name ? 'הגעתי ל' + name + '?' : 'אפשר לדבר רגע?'); }
  async function confirm(d, body) {
    const g = gate(d); if (g) return g;
    const s = read(d), a = s && (s.dials || {})[String((body && body.approval_id) || '')];
    if (a && body.purpose !== undefined && clean(body.purpose, LIM.purposeMax) !== clean(a.purpose, LIM.purposeMax)) return out(409, { error: 'purpose_mismatch' });
    let sec = 0; const f = d.fetch || globalThis.fetch;
    // telephony.js makes two provider calls: it reads the agent's time limit, and places the call. Only their content is completed here.
    const fetch2 = async (u, o) => {
      if (/\/v1\/convai\/agents\//.test(u)) { const r = await f(u, o); if (!r.ok) return r; const j = await r.json(); sec = Number(j && j.conversation_config && j.conversation_config.conversation && j.conversation_config.conversation.max_duration_seconds) || 0; return sec > 0 && sec <= LIM.maxSec ? { ok: true, status: 200, json: async () => j } : { ok: false, status: 409, json: async () => ({}) }; }
      if (/\/sip-trunk\/outbound-call$/.test(u)) { const b = JSON.parse(o.body), v = b.conversation_initiation_client_data.dynamic_variables, name = clean(v.recipient_name, LIM.nameMax); v.recipient_name = name || 'לא צוין שם'; v.opening_line = opening(name); v.call_seconds = String(sec); b.telephony_call_config = { ringing_timeout_secs: LIM.ringSec }; return f(u, { ...o, body: JSON.stringify(b) }); }
      return f(u, o);
    };
    const r = await TEL.dialConfirm({ ...d, fetch: fetch2 }, body);
    if (r.status === 200 && CONV.test(String(r.body.call_id))) { const s2 = read(d), c = s2 && s2.calls[r.body.call_id]; if (c) { c.conversationId = c.conversationId || r.body.call_id; d.writeState(s2); } }
    return r;
  }

  // ---------- what the site shows ----------
  const view = (c) => { const t = summaryOf(c); return { id: c.id, conversationId: CONV.test(String(c.conversationId || c.id)) ? c.conversationId || c.id : '', to: c.to || '', name: c.contactName || '', purpose: c.reason || '', startedAt: c.startedAt, durationSec: c.durationSec || 0, costUsd: c.costUsd || 0, active: !['ended', 'rejected'].includes(c.state), outcome: c.outcome || '', outcomeText: c.outcome ? outcomeText(c) : ['ended', 'rejected'].includes(c.state) ? 'הסתיימה' : 'מחייגת או בשיחה', summary: t.text, summaryReady: t.ready, deleteAt: c.deleteAt || 0 }; };
  function list(d) {
    const g = TEL.overview(d); if (g.status !== 200) return g; // GET rules of the owner check
    const s = read(d) || { calls: {}, dials: {} }, calls = Object.values(s.calls).filter((c) => c.kind === 'outbound').sort((a, b) => b.startedAt - a.startedAt);
    return out(200, { enabled: g.body.enabled && g.body.outbound.enabled, configured: g.body.outbound.configured, dialsToday: (s.usage || {}).dialsToday || 0, dialsPerDay: TEL.LIMITS.dialsPerDay, monthSpentUsd: g.body.outbound.monthSpentUsd, monthlyBudgetUsd: g.body.outbound.monthlyBudgetUsd, retentionDays: 30, calls: calls.slice(0, 100).map(view) });
  }
  // History of the outbound agent through the existing code: the same reader, pointed at the outbound agent for this one request. The stored settings are never changed.
  const shadow = (d) => ({ ...d,
    readState: () => { const s = d.readState(); return s ? { ...s, settings: { ...(s.settings || {}), phoneAgentId: outAgent(d) } } : s; },
    writeState: (s) => { const cur = d.readState() || {}; d.writeState({ ...s, settings: { ...s.settings, phoneAgentId: (cur.settings || {}).phoneAgentId || '' } }); } });
  async function history(d, op, q) {
    if (!outAgent(d)) return out(503, { error: 'outbound_not_configured' });
    const x = shadow(d);
    if (op === 'audio') return TEL.historyAudio(x, q); if (op === 'delete') return TEL.historyDelete(x, q);
    const r = op === 'get' ? await TEL.historyGet(x, q) : await TEL.historyList(x, { ...q, agent: 'phone' }); if (r.status !== 200) return r;
    const s = read(d) || { calls: {} }, local = Object.values(s.calls).filter((c) => c.kind === 'outbound').map(view), by = (id) => local.find((c) => c.conversationId === id);
    if (op === 'get') { const c = by(r.body.id); return out(200, { ...r.body, agent: 'outbound', call: c || null, summary: c && c.summaryReady ? c.summary : r.body.summary }); }
    const rows = r.body.rows.map((h) => ({ ...h, agent: 'outbound', call: by(h.id) || null }));
    if (!(q && q.cursor)) for (const c of local) if (!rows.some((h) => h.id === c.conversationId)) rows.push({ id: c.conversationId || c.id, agent: 'outbound', source: 'phone', startedAt: c.startedAt, durationSec: c.durationSec, status: c.active ? 'in-progress' : 'done', result: '', title: '', userMessages: 0, language: '', costUsd: c.costUsd, hasMessage: false, call: c });
    return out(200, { ...r.body, agent: 'outbound', rows: rows.sort((a, b) => b.startedAt - a.startedAt) });
  }
  return { postCall, sweep, parse, request, confirm, list, history, opening };
}
module.exports = { create, parseRequest, failureOutcome, talkOutcome, outcomeText, LIM, IL };
