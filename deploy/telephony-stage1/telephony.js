'use strict';
// Telephony control plane for Hermes / Maya (phone). Pure logic, every dependency injected: tested with no network and no secrets.
// The phone audio never touches this server: the provider (Twilio / Israeli SIP) talks to ElevenLabs directly. This module decides,
// authorizes, records and notifies. Rules enforced HERE, in code (never only by the model's prompt):
//  - service OFF unless the switch file exists; owner routes need the gateway secret + same origin; agent tools need the tool token.
//  - a call is transferred to the owner ONLY after an explicit owner decision (single use, expiring), and only by the SERVER through
//    the provider adapter. Providers that cannot transfer server-side get no transfer at all (message only); the agent is never
//    given a transfer tool. One transfer per call, loop guards on every transfer.
//  - outbound dialing needs a two-step owner approval bound to the exact destination number, valid for 2 minutes, single use.
//  - limits: concurrent calls, calls per day, call duration, monthly budget, dial attempts per day.
//  - webhooks: ElevenLabs HMAC (timestamp + replay cache), Twilio X-Twilio-Signature (+ event dedupe).
//  - transcripts and summaries are deleted after 30 days (and on request); no audio is stored.
const crypto = require('crypto');

const LIMITS = Object.freeze({
  maxConcurrent: 1,
  callsPerDay: 20,
  maxCallSec: 300,          // = the phone agent's max_duration_seconds (ElevenLabs ends the call there)
  monthlyBudgetUsd: 20,
  dialsPerDay: 5,
  outMonthlyBudgetUsd: 10,   // v3.9: outbound calls have their own monthly budget on top of the overall one
  outCallReserveUsd: 1,      // v3.9: reserved against the budgets from the moment a call is dialed until its real cost arrives (24 h at most)
  redialGuardMs: 600000,     // v3.9: no second dial to the same number this soon (retries, double taps, an unknown first result)
  decisionTtlMs: 120000,     // an owner decision request is valid this long
  dialApprovalTtlMs: 120000, // an outbound dial approval is valid this long
  webhookSkewSec: 300,       // ElevenLabs signature timestamp tolerance
  retentionDays: 30,
  loopWindowMs: 120000,      // a forwarded call arriving this soon after a transfer to the same number is a loop
  pendingPerDay: 10,          // v3.5: unverified browser messages accepted per day
  pendingQueueMax: 30,        // v3.5: open (pending + unverified) messages at any time
  pendingMaxAgeMs: 24 * 3600000, // v3.5: after this without verification a message is marked unverified (kept for the owner, never shown as approved)
  pendingTriesPerDay: 300,    // v3.5: background verification lookups per day (bounds ElevenLabs load)
  pendingPerSweep: 3,         // v3.5: at most this many lookups per sweep (the server sweeps once a minute)
  pendingBackoffMs: Object.freeze([60000, 120000, 300000, 600000, 1800000, 3600000]), // v3.5: retry delays, the last one repeats
  browserMsgsPerDay: 10,     // v3.3: messages stored from browser (non-phone) conversations per day
  browserTriesPerDay: 40,    // v3.3: verification attempts per day (bounds ElevenLabs lookups even with a leaked tool token)
  browserConvMaxAgeMs: 20 * 60000, // v3.3: a browser conversation older than this can no longer produce a message
});

// ---------- helpers ----------
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
function safeEq(a, b) { const A = Buffer.from(String(a || '')), B = Buffer.from(String(b || '')); return A.length > 0 && A.length === B.length && crypto.timingSafeEqual(A, B); }
// Israeli-aware E.164 normalisation: 050-1234567 -> +972501234567, 972... -> +972..., +... kept. Anything else -> '' (rejected).
function e164(n) {
  let s = String(n || '');
  // SIP providers send caller IDs as URIs: "Name" <sip:+972501234567@host;user=phone>, sip:0501234567@host, tel:+972...
  const uri = s.match(/(?:sips?|tel):([^@;>\s]+)/i); if (uri) s = uri[1];
  s = s.replace(/[\s\-().]/g, '');
  if (/^00\d+$/.test(s)) s = '+' + s.slice(2);
  else if (/^0\d{8,9}$/.test(s)) s = '+972' + s.slice(1);
  else if (/^972\d{8,9}$/.test(s)) s = '+' + s;
  return /^\+\d{8,15}$/.test(s) ? s : '';
}
const dayOf = (now) => new Date(now).toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' });
const out = (status, body) => ({ status, body });
const log = (d, ev) => { try { d.log && d.log(ev); } catch { /* never breaks a call */ } };
const redact = (n) => (n ? String(n).slice(0, -4).replace(/\d/g, '•') + String(n).slice(-4) : '');

// ---------- sensitive-data masking (applied before anything is stored or pushed) ----------
// Targeted, not "every long number": phone numbers, prices, dates and order numbers stay readable.
// Masked: payment cards (Luhn + issuer, 13-19 digits, anywhere), and - only next to a keyword in the same or the
// previous few turns - Isracard/partial card numbers, CVV, expiry, Israeli ID, bank account/branch, IBAN (always),
// passwords / one-time codes / PINs. Numbers spoken as Hebrew words are covered too. Israeli phone numbers are never masked.
const MASK_V = 1;
// Hebrew has no \b: a keyword must not be glued to other Hebrew letters (so "מתזמן" is not "ת"ז", "חשבונית" is not "חשבון").
const HEB = 'א-ת';
const hw = (w) => '(?<![' + HEB + '])(?:ו|ה|ב|ל|מ|ש|וה|וב|ול|ומ|שה|שב|של)?(?:' + w + ')(?![' + HEB + '])';
const MASK_CTX = {
  card: new RegExp(hw('כרטיס|כרטיסי|אשראי|ויזה|מאסטרקארד|מאסטר|ישראכרט|אמריקן|אמקס|דיינרס') + '|\\b(?:visa|mastercard|isracard|amex|diners|credit|card)\\b', 'i'),
  cvv: new RegExp(hw('קוד\\s*ה?אבטחה|(?:שלוש|3)\\s*ה?ספרות|בגב\\s*ה?כרטיס') + '|\\b(?:cvv|cvc)\\b', 'i'),
  exp: new RegExp(hw('תוקף|תפוגה') + '|\\bexpir', 'i'),
  id: new RegExp(hw('ת["״\'.]?ז|תעודת\\s*ה?זהות|מספר\\s*ה?זהות|דרכון') + '|\\b(?:id|passport)\\b', 'i'),
  bank: new RegExp(hw('חשבון\\s*ה?בנק|מספר\\s*ה?חשבון|חשבון|בנק|סניף') + '|\\biban\\b', 'i'),
  secret: new RegExp(hw('סיסמה|סיסמא|קוד\\s*ה?אימות|קוד\\s*חד[\\s-]*פעמי|קוד\\s*סודי|קוד\\s*כניסה') + '|\\b(?:password|passcode|otp|pin)\\b', 'i'),
};
// Words that make a number an ordinary reference: order/invoice/tracking numbers are never masked unless they are a full card.
const ORDER_CTX = new RegExp(hw('הזמנה|הזמנות|אסמכתא|אסמכתה|מעקב|משלוח|חשבונית|קבלה|תעודת\\s*משלוח|פנייה|תיק|כרטיס\\s*עבודה|לקוח') + '|\\b(?:order|ref|tracking|invoice|ticket)\\b', 'i');
const CURRENCY_AFTER = /^\s*(?:₪|ש["״]?ח|שקל|שקלים|nis|ils|\$|דולר|יורו|אגורות)/i;
const HE_DIGIT = '(?:ו?(?:אפס|אחת|אחד|שתיים|שתים|שניים|שלוש|שלש|ארבע|חמש|שש|שבע|שמונה|תשע))';
const HE_ONE = '(?<![' + HEB + '])' + HE_DIGIT + '(?![' + HEB + '])';
const HE_RUN = new RegExp(HE_ONE + '(?:[\\s,.-]+' + HE_ONE + ')+', 'g');
const NUM_RUN = /\+?\d(?:[\s\-./]?\d)*/g;
function luhn(dg) { let sum = 0; for (let i = 0; i < dg.length; i++) { let x = +dg[dg.length - 1 - i]; if (i % 2) { x *= 2; if (x > 9) x -= 9; } sum += x; } return sum % 10 === 0; }
const cardIssuer = (dg) => /^(4|5[1-5]|2[2-7]|3[47]|3[068]|35|6011|65|62)/.test(dg);
const phoneLike = (dg, raw) => /^(?:972|0)(?:5\d|7\d|[2-489])\d{7}$/.test(dg) || (/^\+/.test(raw) && dg.length <= 15 && !luhn(dg));
function ctxOf(before) {
  const w = before.slice(-60), near = before.slice(-25), k = {};
  for (const [n, re] of Object.entries(MASK_CTX)) k[n] = re.test(w);
  k.branch = /סניף/.test(near); k.order = ORDER_CTX.test(near);
  return k;
}
function shouldMask(dg, raw, k, armed, after) {
  if (dg.length >= 13 && dg.length <= 19 && luhn(dg) && (cardIssuer(dg) || k.card) && !/^\+/.test(raw)) return 'כרטיס';
  if (phoneLike(dg, raw) || k.order || CURRENCY_AFTER.test(after)) return '';
  if (k.card && dg.length >= 8 && dg.length <= 19) return 'כרטיס';
  if ((k.exp || k.cvv) && (k.card || k.cvv || armed) && /^(0[1-9]|1[0-2])[\s/.-]+(\d{2}|20\d{2})$/.test(raw.trim())) return 'תוקף';
  if (k.cvv && dg.length >= 3 && dg.length <= 4) return 'קוד';
  if (k.id && dg.length >= 5 && dg.length <= 9) return 'ת"ז';
  if (k.bank && (dg.length >= 5 || (k.branch && dg.length >= 3)) && dg.length <= 13) return 'חשבון';
  if (k.secret && dg.length >= 3 && dg.length <= 12) return 'קוד';
  if (armed && dg.length >= 4) return 'פרט רגיש';
  return '';
}
// prev: raw text of the previous turn (context only); armed: a sensitive keyword appeared in the last turns.
function maskText(text, prev = '', armed = false) {
  let t = String(text || ''); if (!t) return t;
  t = t.replace(/\bIL\d{2}(?:[\s-]?\d){19}\b/gi, '[חשבון הוסתר]');
  t = t.replace(new RegExp('(' + MASK_CTX.secret.source + ')((?:\\s*(?:שלי|שלו|שלה|היא|הוא|זה|זו|:|-|=))*\\s*)([^\\s,.;]{3,40})', 'gi'),
    (all, kw, _k, sep, tok) => (/\d/.test(tok) || /סיסמ|password|passcode/i.test(kw) ? kw + sep + '[קוד הוסתר]' : all));
  const base = String(prev).slice(-80) + '\n';
  t = t.replace(NUM_RUN, (raw, off, whole) => {
    const dg = raw.replace(/\D/g, ''); if (dg.length < 3) return raw;
    const why = shouldMask(dg, raw, ctxOf(base + whole.slice(0, off)), armed, whole.slice(off + raw.length, off + raw.length + 12));
    return why ? '[' + why + ' הוסתר]' : raw;
  });
  t = t.replace(HE_RUN, (raw, off, whole) => {
    const n = raw.split(/[\s,.-]+/).filter(Boolean).length, k = ctxOf(base + whole.slice(0, off));
    if (k.order && n < 13) return raw;
    const why = n >= 13 ? 'כרטיס' : k.card && n >= 8 ? 'כרטיס' : (k.id || k.bank) && n >= 5 ? 'פרט רגיש' : (k.cvv || k.secret) && n >= 3 && n <= 6 ? 'קוד' : armed && n >= 4 && n !== 9 && n !== 10 ? 'פרט רגיש' : '';
    return why ? '[' + why + ' הוסתר]' : raw;
  });
  return t;
}
const anyCtx = (s) => Object.values(MASK_CTX).some((re) => re.test(String(s || '')));
function maskTurns(turns) {
  let prev = '', armedFor = 0;
  return turns.map((tr) => {
    const raw = tr.text, text = maskText(raw, prev, armedFor > 0 && tr.role === 'user');
    if (anyCtx(raw)) armedFor = 3; else if (armedFor > 0) armedFor -= 1;
    prev = raw; return { ...tr, text };
  });
}
// One-time scrub of data stored by an earlier version (idempotent: masked text is never masked again).
function scrubState(s) {
  for (const c of Object.values(s.calls || {})) {
    if (c.summary) c.summary = maskText(c.summary);
    if (c.reason) c.reason = maskText(c.reason);
    if (c.callerName) c.callerName = maskText(c.callerName);
    if (Array.isArray(c.transcript)) c.transcript = maskTurns(c.transcript);
  }
  for (const m of (s.messages || []).concat(s.pending || [])) for (const f of ['name', 'subject', 'text']) if (m[f]) m[f] = maskText(m[f]);
  for (const a of Object.values(s.dials || {})) if (a.purpose) a.purpose = maskText(a.purpose);
}

function blank() { return { calls: {}, alias: {}, messages: [], contacts: [], settings: { ownerNumber: '', mayaNumber: '', forwardingNumbers: [], phoneAgentId: '', browserAgentId: '', messageNotify: 'urgent' }, dials: {}, seen: {}, usage: { day: '', month: '', callsToday: 0, dialsToday: 0, costMonthUsd: 0, browserMsgsToday: 0, browserTriesToday: 0, pendingToday: 0, pendingTriesToday: 0, translateToday: 0, translateCostToday: 0 }, transfers: [], bconv: {}, pending: [], health: blankHealth() }; }
// A state file that exists but cannot be read must NEVER be treated as empty: the next save would erase every call and
// message. The server's readState returns null only when the file does not exist and throws on any other error; the
// error is passed on (the request fails, nothing is written) and the owner gets one alert per hour.
let stateAlertAt = 0;
function load(d) {
  let s = null;
  try { s = d.readState(); } catch (e) {
    log(d, { ev: 'tel_state_unreadable', code: (e && e.code) || (e instanceof SyntaxError ? 'bad_json' : 'error') }); // never the word SyntaxError: the installer reads it as a code error
    if (d.now - stateAlertAt >= 3600000) { stateAlertAt = d.now; Promise.resolve().then(() => d.push({ title: '⚠️ טלפוניה: קובץ הנתונים לא נקרא', body: 'הטלפוניה עצרה כדי לא למחוק נתונים. בדוק את data/telephony.json בשרת.', url: '/telephony', tag: 'telhealth-state', source: 'telephony' })).catch(() => {}); }
    // never rethrow the parser's message: it can quote part of the file (personal data) into the service log
    const safe = new Error('tel_state_unreadable'); safe.code = (e && e.code) || 'bad_json'; throw safe;
  }
  if (s !== null && (typeof s !== 'object' || Array.isArray(s))) { const e = new Error('state_not_object'); log(d, { ev: 'tel_state_unreadable', code: 'not_object' }); throw e; }
  const b = blank(); s = s && typeof s === 'object' ? { ...b, ...s, settings: { ...b.settings, ...(s.settings || {}) }, usage: { ...b.usage, ...(s.usage || {}) }, health: { ...blankHealth(), ...(s.health || {}) } } : b;
  const day = dayOf(d.now), month = day.slice(0, 7);
  if (s.usage.day !== day) { s.usage.day = day; s.usage.callsToday = 0; s.usage.dialsToday = 0; s.usage.browserMsgsToday = 0; s.usage.browserTriesToday = 0; s.usage.pendingToday = 0; s.usage.pendingTriesToday = 0; s.usage.translateToday = 0; s.usage.translateCostToday = 0; s.usage.triageAiToday = 0; s.usage.triageAiCostToday = 0; }
  if (s.usage.month !== month) { s.usage.month = month; s.usage.costMonthUsd = 0; s.usage.outCostMonthUsd = 0; }
  if (!Array.isArray(s.pending)) s.pending = [];
  if (!s.he || typeof s.he !== 'object' || Array.isArray(s.he)) s.he = {};
  purge(s, d.now);
  if (s.maskV !== MASK_V) { scrubState(s); s.maskV = MASK_V; }
  return s;
}
function save(d, s) { d.writeState(s); }
// A call is stored under its provider call id (Twilio CallSid / SIP call id) and is also reachable by the ElevenLabs
// conversation id, because SIP trunks do not always deliver a provider call id to the agent's tools.
function callOf(s, key) { key = String(key || ''); if (!key) return null; return s.calls[key] || (s.alias && s.alias[key] && s.calls[s.alias[key]]) || null; }
function bodyCall(s, body) { return callOf(s, body && body.call_id) || callOf(s, body && body.conversation_id); }
function purge(s, now) {
  const cut = now - LIMITS.retentionDays * 86400000;
  for (const [id, c] of Object.entries(s.calls)) if ((c.startedAt || 0) < cut) delete s.calls[id];
  for (const [a, id] of Object.entries(s.alias || {})) if (!s.calls[id]) delete s.alias[a];
  s.messages = s.messages.filter((m) => (m.at || 0) >= cut);
  if (Array.isArray(s.pending)) s.pending = s.pending.filter((p) => (p.at || 0) >= cut); // controlled deletion: unverified messages follow the same 30-day retention
  for (const [k, v] of Object.entries(s.he || {})) if (!v || (v.at || 0) < cut) delete s.he[k]; // cached Hebrew texts follow the same 30-day retention
  for (const [k, t] of Object.entries(s.seen)) if (t < now - 3600000) delete s.seen[k];
  if (s.health && s.health.events) for (const [k, e] of Object.entries(s.health.events)) if ((e.last || 0) < cut) delete s.health.events[k];
  for (const [k, a] of Object.entries(s.dials)) if ((a.createdAt || 0) < now - 86400000) delete s.dials[k];
  s.transfers = s.transfers.filter((t) => t.at >= now - 86400000);
  if (!s.bconv || typeof s.bconv !== 'object') s.bconv = {};
  for (const [k, t] of Object.entries(s.bconv)) if (t < cut) delete s.bconv[k];
}
function isOff(d) { try { return !!d.killed(); } catch { return true; } }
function contactOf(s, number) { const n = e164(number); return n ? s.contacts.find((c) => e164(c.number) === n) || null : null; }
const active = (s) => Object.values(s.calls).filter((c) => !['ended', 'rejected'].includes(c.state));

// ---------- auth ----------
// read=true (GET overview only): browsers send no Origin on a same-origin GET, so a missing Origin is accepted there, but only
// when the browser does not mark the request as cross-site (Sec-Fetch-Site). Every change (POST) still needs a matching Origin.
function ownerOk(d, read = false) {
  let tok = ''; try { tok = String(d.readGatewayToken() || '').trim(); } catch { tok = ''; }
  if (tok.length < 32 || !safeEq((d.headers || {})['x-mcp-token'], tok)) return out(401, { error: 'auth' });
  const h = d.headers || {}, o = String(h.origin || ''), host = String(h.host || ''), sfs = String(h['sec-fetch-site'] || '');
  if (read && !o) return !sfs || sfs === 'same-origin' || sfs === 'none' ? null : out(403, { error: 'origin' });
  try { if (!o || !host || new URL(o).host !== host) return out(403, { error: 'origin' }); } catch { return out(403, { error: 'origin' }); }
  return null;
}
function toolOk(d) {
  let tok = ''; try { tok = String(d.readToolToken() || '').trim(); } catch { tok = ''; }
  if (tok.length >= 32 && safeEq((d.headers || {})['x-tel-tool-token'], tok)) return null;
  if (tok.length >= 32) noteAuthFail(d); // not configured yet = expected refusal, not an incident
  return out(401, { error: 'auth' });
}

// ---------- health monitoring (no calls, no cost) ----------
// Significant faults push ONE alert per kind per HEALTH.perKindMs and at most HEALTH.perDay alerts a day (no flood).
// CRITICAL kinds (a caller's message is lost, or the service is on but cannot work) are never silenced by the daily cap
// and repeat after HEALTH.criticalPerKindMs. Nothing disappears: suppressed occurrences are counted and the next alert
// says how many happened since the previous one; the admin screen always shows every kind with its full count.
// Unauthenticated failures (wrong token / bad signature) are counted in memory only, so a stranger hitting the public
// webhook paths can never make the server write its state file; they alert only above a threshold.
const HEALTH = Object.freeze({ perKindMs: 6 * 3600000, criticalPerKindMs: 3600000, perDay: 4, authWindowMs: 600000, authThreshold: 5, critical: Object.freeze(['message_lost', 'config_broken']) });
const ALERT_TEXT = {
  auth_failures: ['⚠️ טלפוניה: ניסיונות גישה שנדחו', 'בקשות לטלפוניה עם טוקן או חתימה שגויים. בדוק את הסודות ב-ElevenLabs.'],
  message_lost: ['⚠️ טלפוניה: שיחה בלי הודעה', 'מתקשר דיבר עם מאיה אבל ההודעה לא נשמרה ולא שוחזרה. בדוק את השיחה.'],
  browser_verify_error: ['⚠️ טלפוניה: אימות שיחת דפדפן נכשל', 'לא ניתן היה לאמת מול ElevenLabs שיחת דפדפן שביקשה לשמור הודעה. ההודעה נשמרה כממתינה והאימות יחזור על עצמו.'],
  browser_unverified: ['⚠️ טלפוניה: הודעת דפדפן לא אומתה', 'הודעה מהדפדפן לא אומתה מול ElevenLabs תוך 24 שעות. היא נשמרה לבדיקה שלך בלשונית ההודעות ולא נחשבת הודעה רגילה.'],
  tool_unknown_call: ['⚠️ טלפוניה: הכלי לא מזהה את השיחה', 'take_message הגיע לשיחה לא מוכרת. ייתכן ש-webhook הפתיחה לא מוגדר.'],
  post_call_missing: ['⚠️ טלפוניה: לא התקבל דוח סיום', 'שיחה הסתיימה בלי דוח סיום מ-ElevenLabs. בדוק את webhook סיום השיחה.'],
  calls_while_off: ['⚠️ טלפוניה: שיחות כשהשירות כבוי', 'מתקשרים מגיעים למאיה בזמן שהשירות כבוי ושומעים סירוב.'],
  config_broken: ['⚠️ טלפוניה: השירות פעיל אבל ההגדרות חסרות', 'סוד, מזהה סוכנת או מספר חסרים בשרת. כל השיחות ייכשלו.'],
};
const authFails = []; let authRecordedAt = 0; // in-memory (process lifetime)
function noteAuthFail(d) {
  const now = d.now; authFails.push(now);
  while (authFails.length && authFails[0] < now - HEALTH.authWindowMs) authFails.shift();
  if (authFails.length > 1000) authFails.splice(0, authFails.length - 1000);
  // Above the threshold the state file is written at most once per window, however many requests arrive.
  if (authFails.length >= HEALTH.authThreshold && now - authRecordedAt >= HEALTH.authWindowMs) {
    authRecordedAt = now; const s = load(d); healthEvent(d, s, 'auth_failures', { count: authFails.length }); save(d, s);
  }
}
const _resetHealthMemory = () => { authFails.length = 0; authRecordedAt = 0; stateAlertAt = 0; }; // tests only
// Records an event; returns true when state changed. Pushes only if the throttle allows.
function healthEvent(d, s, kind, extra = {}) {
  if (!s.health) s.health = blankHealth();
  const h = s.health, e = h.events[kind] || (h.events[kind] = { count: 0, first: d.now, last: 0 });
  e.count += 1; e.last = d.now; Object.assign(e, extra);
  log(d, { ev: 'tel_health', kind });
  const day = dayOf(d.now); if (h.alertDay !== day) { h.alertDay = day; h.alertsToday = 0; }
  const lastAlert = h.alerts[kind] || 0, critical = HEALTH.critical.includes(kind);
  const due = d.now - lastAlert >= (critical ? HEALTH.criticalPerKindMs : HEALTH.perKindMs) && (critical || h.alertsToday < HEALTH.perDay);
  if (!due) { e.suppressed = (e.suppressed || 0) + 1; return true; }
  h.alerts[kind] = d.now; if (!critical) h.alertsToday += 1;
  const [title, body] = ALERT_TEXT[kind] || ['⚠️ טלפוניה', kind];
  const more = e.suppressed ? ` (ועוד ${e.suppressed} מאז ההתראה הקודמת)` : ''; e.suppressed = 0;
  Promise.resolve().then(() => d.push({ title, body: body + more, url: '/telephony', tag: 'telhealth-' + kind, source: 'telephony' })).catch(() => {});
  return true;
}
const blankHealth = () => ({ events: {}, alerts: {}, alertDay: '', alertsToday: 0, lastOk: {} });
const markOk = (d, s, what) => { if (!s.health) s.health = blankHealth(); s.health.lastOk[what] = d.now; };
// Readiness without placing a call: are the secrets readable and the settings complete? Booleans only, never values.
function readiness(d, s) {
  let tool = false, hook = false;
  try { tool = String(d.readToolToken() || '').trim().length >= 32; } catch { tool = false; }
  try { hook = String(d.readWebhookSecret() || '').trim().length >= 16; } catch { hook = false; }
  const sip = !(d.adapter && d.adapter.capabilities && d.adapter.capabilities().serverTransfer);
  return { toolToken: tool, webhookSecret: hook, mayaNumber: !!e164(s.settings.mayaNumber), phoneAgentId: !!s.settings.phoneAgentId || !sip };
}

// ---------- webhook signatures ----------
// ElevenLabs: header "ElevenLabs-Signature: t=<unix>,v0=<hex hmac sha256 of `${t}.${rawBody}`>"
function verifyElevenLabs(d, raw, header) {
  let secret = ''; try { secret = String(d.readWebhookSecret() || '').trim(); } catch { secret = ''; }
  if (secret.length < 16) return { ok: false, why: 'no_secret' };
  const parts = Object.fromEntries(String(header || '').split(',').map((p) => p.trim().split('=')).filter((x) => x.length === 2));
  const t = Number(parts.t), v0 = parts.v0;
  if (!Number.isFinite(t) || !v0) return { ok: false, why: 'malformed' };
  if (Math.abs(d.now / 1000 - t) > LIMITS.webhookSkewSec) return { ok: false, why: 'stale' };
  const want = crypto.createHmac('sha256', secret).update(t + '.' + raw).digest('hex');
  if (!safeEq(v0, want)) return { ok: false, why: 'bad_signature' };
  return { ok: true, replayKey: 'el:' + v0 };
}
// Twilio: X-Twilio-Signature = base64(HMAC-SHA1(authToken, fullUrl + concat(sorted key+value)))
function twilioSignature(authToken, url, params) {
  const data = url + Object.keys(params || {}).sort().map((k) => k + params[k]).join('');
  return crypto.createHmac('sha1', authToken).update(data).digest('base64');
}
function verifyTwilio(d, url, params, header) {
  let tok = ''; try { tok = String(d.readTwilioAuth() || '').trim(); } catch { tok = ''; }
  if (tok.length < 16) return { ok: false, why: 'no_secret' };
  return safeEq(header, twilioSignature(tok, url, params)) ? { ok: true } : { ok: false, why: 'bad_signature' };
}

// ---------- inbound ----------
// ElevenLabs conversation-initiation webhook (called once per inbound call, before the agent speaks).
function init(d, body) {
  const g = toolOk(d); if (g) return g;
  const s = load(d);
  const callId = String((body && (body.call_sid || body.call_id || body.conversation_id)) || '');
  const aliasesOf = () => [body.call_sid, body.call_id, body.conversation_id].map((x) => String(x || '')).filter((x) => x && x !== callId);
  const from = e164(body && body.caller_id), to = e164(body && body.called_number);
  const vars = (kind, extra = {}) => out(200, { type: 'conversation_initiation_client_data', dynamic_variables: { caller_kind: kind, caller_name: '', ...extra } });
  if (isOff(d)) { healthEvent(d, s, 'calls_while_off'); save(d, s); return vars('service_off'); }
  if (!callId) return vars('service_off');
  markOk(d, s, 'init');
  const dup = callOf(s, callId) || aliasesOf().map((a) => callOf(s, a)).find(Boolean);
  if (dup) return vars(dup.kind, { caller_name: dup.contactName || '' }); // duplicate webhook: same answer
  if (!s.alias) s.alias = {};
  for (const a of aliasesOf()) s.alias[a] = callId;
  const c = contactOf(s, from);
  let kind = c ? c.kind : 'unknown';
  if (kind === 'blocked') {
    s.calls[callId] = { id: callId, from, to, kind, state: 'rejected', startedAt: d.now, endedAt: d.now, transfers: 0, reason: 'blocked' };
    save(d, s); log(d, { ev: 'tel_blocked', from: redact(from) }); return vars('blocked');
  }
  if (active(s).length >= LIMITS.maxConcurrent || s.usage.callsToday >= LIMITS.callsPerDay || s.usage.costMonthUsd >= LIMITS.monthlyBudgetUsd) {
    const why = active(s).length >= LIMITS.maxConcurrent ? 'busy' : s.usage.callsToday >= LIMITS.callsPerDay ? 'daily_limit' : 'budget';
    log(d, { ev: 'tel_refused', why }); return vars('service_busy', { refuse_reason: why });
  }
  const forwardedFrom = e164(body && body.forwarded_from);
  s.calls[callId] = { id: callId, from, to, kind, contactName: c ? c.name : '', state: 'screening', startedAt: d.now, transfers: 0, forwardedFrom };
  s.usage.callsToday += 1;
  save(d, s); log(d, { ev: 'tel_inbound', kind });
  return vars(kind, { caller_name: c ? c.name : '' });
}

// Agent tool: the caller said who they are and why. Sends ONE push to the owner and opens a decision window.
async function screen(d, body) {
  const g = toolOk(d); if (g) return g;
  if (isOff(d)) return out(503, { error: 'disabled' });
  const s = load(d), c = bodyCall(s, body);
  if (!c || c.state === 'ended' || c.state === 'rejected') return out(404, { error: 'no_call' });
  c.callerName = maskText(String((body && body.name) || c.contactName || '').slice(0, 80));
  c.reason = maskText(String((body && body.reason) || '').slice(0, 300));
  c.urgency = ['low', 'normal', 'high'].includes(body && body.urgency) ? body.urgency : 'normal';
  if (!c.decision) {
    c.decision = { id: crypto.randomUUID(), state: 'pending', createdAt: d.now, expiresAt: d.now + LIMITS.decisionTtlMs };
    c.state = 'awaiting_owner';
    save(d, s);
    try {
      await d.push({ title: '📞 ' + (c.callerName || c.contactName || 'מתקשר') + (c.kind === 'vip' ? ' ⭐' : ''), body: (c.from || 'מספר חסוי') + ' · ' + (c.reason || 'ללא סיבה'), url: '/telephony?call=' + encodeURIComponent(c.id) + '&d=' + c.decision.id, tag: 'tel-' + c.id, source: 'telephony' });
    } catch { log(d, { ev: 'tel_push_failed' }); }
  } else save(d, s);
  return out(200, { status: c.decision.state, wait_seconds: Math.max(0, Math.ceil((c.decision.expiresAt - d.now) / 1000)) });
}

// Agent tool: poll the owner's decision. On "approved" the SERVER transfers (once); the model never holds a transfer tool.
async function checkDecision(d, body) {
  const g = toolOk(d); if (g) return g;
  const s = load(d), c = bodyCall(s, body);
  if (!c || !c.decision) return out(404, { error: 'no_decision' });
  const dec = c.decision;
  if (dec.state === 'pending' && d.now > dec.expiresAt) { dec.state = 'timeout'; c.state = 'taking_message'; save(d, s); }
  if (dec.state === 'approved' && c.state === 'awaiting_owner') {
    const r = await transfer(d, s, c);
    save(d, s);
    return out(200, { status: r.ok ? 'transferring' : 'take_message', note: r.ok ? '' : r.why });
  }
  if (dec.state === 'declined' || dec.state === 'message') { c.state = 'taking_message'; save(d, s); }
  return out(200, { status: dec.state === 'declined' ? 'take_message' : dec.state === 'message' ? 'take_message' : dec.state === 'timeout' ? 'take_message' : ['transferring', 'transferred'].includes(c.state) ? 'transferring' : c.state === 'taking_message' ? 'take_message' : 'pending' });
}

async function transfer(d, s, c) {
  const owner = e164(s.settings.ownerNumber), maya = e164(s.settings.mayaNumber);
  const fwd = (s.settings.forwardingNumbers || []).map(e164).filter(Boolean);
  const fail = (why) => { c.state = 'taking_message'; c.transferBlocked = why; log(d, { ev: 'tel_transfer_blocked', why }); return { ok: false, why }; };
  if (!owner) return fail('no_owner_number');
  if (c.transfers >= 1) return fail('already_transferred');
  if (owner === maya) return fail('loop_owner_is_maya');
  if (c.from && (c.from === owner || c.from === maya)) return fail('loop_caller_is_owner_or_maya');
  // A call forwarded from the owner's own line (e.g. Partner "no answer" forwarding) must not ring that same line again.
  if (c.forwardedFrom && (c.forwardedFrom === owner || fwd.includes(c.forwardedFrom))) return fail('loop_forwarded_from_owner');
  if (s.transfers.some((t) => t.to === owner && d.now - t.at < LIMITS.loopWindowMs)) return fail('loop_recent_transfer');
  const cap = d.adapter && d.adapter.capabilities ? d.adapter.capabilities() : {};
  if (!cap.serverTransfer) return fail('provider_cannot_transfer');
  c.transfers += 1; c.state = 'transferring'; s.transfers.push({ to: owner, at: d.now, call: c.id });
  save(d, s); // persist BEFORE the provider call: a parallel poll sees "transferring" and can never transfer a second time
  let r = null; try { r = await d.adapter.transfer({ callId: c.id, providerCallId: c.id, to: owner }); } catch { r = null; }
  if (!r || !r.ok) return fail('provider_error');
  c.state = 'transferred'; log(d, { ev: 'tel_transferred' }); return { ok: true };
}

// Agent tool: store a message (also the path for decline / timeout / transfer failure).
function takeMessage(d, body) {
  const g = toolOk(d); if (g) return g;
  const s = load(d), c = bodyCall(s, body);
  if (!c) { healthEvent(d, s, 'tool_unknown_call'); save(d, s); return out(404, { error: 'no_call' }); }
  if (c.messageId) return out(200, { ok: true, duplicate: true });
  markOk(d, s, 'tool');
  const m = { id: crypto.randomUUID(), callId: c.id, at: d.now, source: 'tool', complete: true, from: c.from, name: maskText(String((body && body.name) || c.callerName || '').slice(0, 80)), callback: e164(body && body.callback) || c.from || '', subject: maskText(String((body && body.subject) || c.reason || '').slice(0, 300)), urgency: ['low', 'normal', 'high'].includes(body && body.urgency) ? body.urgency : 'normal', text: maskText(String((body && body.text) || '').slice(0, 2000)), read: false };
  const tri = triageOff(d) ? null : applyTriage(m, body, 'phone'); // v3.7: switch OFF = stored exactly as before
  s.messages.push(m); c.messageId = m.id; c.state = 'message_taken';
  save(d, s); log(d, tri ? { ev: 'tel_message', cat: m.category, urg: m.urgency } : { ev: 'tel_message' });
  if (tri) triageAiKick(d, m.id);
  // Spec: no routine notification per call. Push only urgent messages (or VIP callers) unless the owner chose "all".
  const notify = tri ? triageNotify(d, s, m, c.kind === 'vip') : s.settings.messageNotify === 'all' || m.urgency === 'high' || c.kind === 'vip';
  if (notify) Promise.resolve().then(() => d.push({ title: '✉️ הודעה מ' + (m.name || 'מתקשר'), body: m.subject || 'הודעה חדשה', url: '/telephony?msg=' + m.id, tag: 'telmsg-' + m.id, source: 'telephony' })).catch(() => {});
  return out(200, { ok: true });
}

// v3.3 - take_message for BROWSER conversations (Maya in the web page; no phone call, no SIP, no call record).
// The shared tool token alone is NOT enough: the message must belong to a real, recent, non-phone conversation of the configured
// browser agent, verified server-side with ElevenLabs (d.verifyConversation), stored once per conversation, and capped per day.
const CONV_ID = /^conv_[A-Za-z0-9]{8,64}$/;
// Reduces an ElevenLabs "get conversation" response to what the verification needs. Only the web SDK sources count as browser;
// everything else (Twilio, SIP trunk, WhatsApp, unknown) is treated as "not a browser conversation" and refused here.
const BROWSER_SOURCES = ['js_sdk', 'react_sdk', 'widget'];
function parseConversation(j) {
  if (!j || typeof j !== 'object') return null;
  const md = j.metadata || {}, ci = (j.conversation_initiation_client_data || {}).source_info || {};
  const src = String(md.conversation_initiation_source || ci.source || '');
  return { agentId: String(j.agent_id || ''), startedAt: Number(md.start_time_unix_secs) * 1000, isPhone: !!md.phone_call || !BROWSER_SOURCES.includes(src),
    userTurns: Array.isArray(j.transcript) ? j.transcript.filter((x) => x && x.role === 'user' && x.message).length : 0 };
}
// Its own switch (d.browserKilled, file data/tel-browser-on): the phone/SIP service switch is not involved, so browser messages can be on while phone calls are off.
const browserOff = (d) => { try { return typeof d.browserKilled !== 'function' || !!d.browserKilled(); } catch { return true; } };
async function takeBrowserMessage(d, body) {
  const g = toolOk(d); if (g) return g;
  if (browserOff(d)) return out(503, { error: 'disabled' });
  const id = String((body && body.conversation_id) || '');
  if (!CONV_ID.test(id)) return out(400, { error: 'conversation_id' });
  let s = load(d);
  const agent = String(s.settings.browserAgentId || '');
  if (!agent || typeof d.verifyConversation !== 'function') return out(503, { error: 'not_configured' });
  if (s.bconv[id]) return out(200, { ok: true, duplicate: true });
  if ((s.usage.browserMsgsToday || 0) >= LIMITS.browserMsgsPerDay) return out(429, { error: 'daily_limit' });
  if ((s.usage.browserTriesToday || 0) >= LIMITS.browserTriesPerDay) return out(429, { error: 'daily_limit' });
  s.usage.browserTriesToday = (s.usage.browserTriesToday || 0) + 1; save(d, s);
  let v = null, failed = false;
  try { v = await d.verifyConversation(id); } catch { failed = true; }
  s = load(d); // the verification awaited: re-read, so a concurrent request for the same conversation cannot store twice
  if (s.bconv[id]) return out(200, { ok: true, duplicate: true });
  if (failed) healthEvent(d, s, 'browser_verify_error');
  // Three outcomes: ok (store now), negative (the conversation exists and is certainly not a browser conversation of this agent: refuse),
  // temp (not found yet / no transcript yet / ElevenLabs unreachable: keep the message as PENDING and verify again later - never lose it).
  const verdict = failed ? 'temp' : classifyConv(v, agent, d.now);
  if (verdict === 'negative') { save(d, s); log(d, { ev: 'tel_browser_msg_refused' }); return out(403, { error: 'not_verified' }); }
  const m = { id: crypto.randomUUID(), callId: '', convId: id, at: d.now, source: 'browser', complete: true, from: '',
    name: maskText(String((body && body.name) || '').slice(0, 80)), callback: e164(body && body.callback) || '',
    subject: maskText(String((body && body.subject) || '').slice(0, 300)), urgency: ['low', 'normal', 'high'].includes(body && body.urgency) ? body.urgency : 'normal',
    text: maskText(String((body && body.text) || '').slice(0, 2000)), read: false };
  if (!m.subject && !m.text) { save(d, s); return out(400, { error: 'empty_message' }); }
  if (!triageOff(d)) applyTriage(m, body, 'browser'); // v3.7: the browser path never sees phone numbers or contacts; pending copies keep these fields
  if (verdict === 'ok') {
    if ((s.usage.browserMsgsToday || 0) >= LIMITS.browserMsgsPerDay) { save(d, s); return out(429, { error: 'daily_limit' }); }
    s.messages.push(m); s.bconv[id] = d.now; s.usage.browserMsgsToday = (s.usage.browserMsgsToday || 0) + 1;
    save(d, s); log(d, { ev: 'tel_message', src: 'browser' });
    notifyMessage(d, s, m); if (m.triage) triageAiKick(d, m.id);
    return out(200, { ok: true });
  }
  if ((s.usage.pendingToday || 0) >= LIMITS.pendingPerDay || s.pending.length >= LIMITS.pendingQueueMax) { save(d, s); return out(429, { error: 'daily_limit' }); }
  const { complete, read, callId, from, ...rest } = m; void complete; void read; void callId; void from;
  s.pending.push({ ...rest, state: 'pending', tries: 1, nextAt: d.now + LIMITS.pendingBackoffMs[0], lastResult: failed ? 'unreachable' : v ? 'no_transcript' : 'not_found' });
  s.bconv[id] = d.now; s.usage.pendingToday = (s.usage.pendingToday || 0) + 1;
  save(d, s); log(d, { ev: 'tel_browser_msg_pending' });
  return out(200, { ok: true, pending: true }); // stored, NOT yet a confirmed message: no push, not in the messages list
}
// Verification verdict for a conversation lookup. refNow = when the message was taken (the age rule is about that moment, not about now).
function classifyConv(v, agent, refNow) {
  if (!v) return 'temp'; // 404: the conversation may simply not exist yet on ElevenLabs' side
  const st = Number(v.startedAt);
  if (v.agentId !== agent || v.isPhone) return 'negative';
  if (!Number.isFinite(st)) return 'temp';
  if (st > refNow + 60000 || refNow - st > LIMITS.browserConvMaxAgeMs) return 'negative';
  return Number(v.userTurns) >= 1 ? 'ok' : 'temp';
}
function notifyMessage(d, s, m) {
  const notify = m.triage && !triageOff(d) ? triageNotify(d, s, m, false) : s.settings.messageNotify === 'all' || m.urgency === 'high';
  if (notify) Promise.resolve().then(() => d.push({ title: '✉️ הודעה מ' + (m.name || 'מתקשר') + ' (דפדפן)', body: m.subject || 'הודעה חדשה', url: '/telephony?msg=' + m.id, tag: 'telmsg-' + m.id, source: 'telephony' })).catch(() => {});
}
// Background verification of PENDING browser messages (called from sweep, once a minute; independent of the phone/SIP switch).
// Backoff 1,2,5,10,30,60 min (then hourly), at most pendingPerSweep lookups per sweep and pendingTriesPerDay per day, so a slow
// ElevenLabs is never hammered. After pendingMaxAgeMs without verification the message becomes UNVERIFIED (kept for the owner).
async function sweepPending(d) {
  let s = load(d);
  if (!s.pending.length) return;
  let dirty = false;
  for (const p of s.pending) if (p.state === 'pending' && d.now - p.at > LIMITS.pendingMaxAgeMs) { p.state = 'unverified'; p.unverifiedAt = d.now; healthEvent(d, s, 'browser_unverified'); dirty = true; }
  if (dirty) save(d, s);
  const agent = String(s.settings.browserAgentId || '');
  if (browserOff(d) || !agent || typeof d.verifyConversation !== 'function') return; // switch off: nothing is looked up, pending stays as it is
  const due = s.pending.filter((p) => p.state === 'pending' && p.nextAt <= d.now).sort((a, b) => a.nextAt - b.nextAt).slice(0, LIMITS.pendingPerSweep).map((p) => p.id);
  for (const pid of due) {
    s = load(d);
    const p = s.pending.find((x) => x.id === pid); if (!p || p.state !== 'pending') continue; // discarded or accepted meanwhile
    if ((s.usage.pendingTriesToday || 0) >= LIMITS.pendingTriesPerDay) { save(d, s); return; }
    s.usage.pendingTriesToday = (s.usage.pendingTriesToday || 0) + 1; p.tries = (p.tries || 0) + 1; save(d, s); // counted BEFORE the lookup: a crash cannot grant free retries
    let v = null, failed = false;
    try { v = await d.verifyConversation(p.convId); } catch { failed = true; }
    s = load(d);
    const q = s.pending.find((x) => x.id === pid); if (!q || q.state !== 'pending') continue;
    const verdict = failed ? 'temp' : classifyConv(v, agent, q.at);
    if (verdict === 'ok') {
      s.pending = s.pending.filter((x) => x.id !== pid);
      const { state, tries, nextAt, lastResult, ...base } = q; void state; void tries; void nextAt; void lastResult;
      const m = { ...base, callId: '', from: '', complete: true, verifiedAt: d.now, read: false };
      s.messages.push(m); s.usage.browserMsgsToday = (s.usage.browserMsgsToday || 0) + 1;
      save(d, s); log(d, { ev: 'tel_message', src: 'browser_verified_later' }); notifyMessage(d, s, m);
    } else if (verdict === 'negative') {
      s.pending = s.pending.filter((x) => x.id !== pid); save(d, s); log(d, { ev: 'tel_browser_msg_refused', later: true }); // certain: not a browser conversation of this agent
    } else {
      q.nextAt = d.now + LIMITS.pendingBackoffMs[Math.min(q.tries - 1, LIMITS.pendingBackoffMs.length - 1)]; q.lastResult = failed ? 'unreachable' : v ? 'no_transcript' : 'not_found';
      if (failed) healthEvent(d, s, 'browser_verify_error');
      save(d, s);
    }
  }
}
// Owner decision on a message that could not be verified: accept it as a message (marked owner-accepted, never "verified") or discard it.
function pendingAction(d, body) {
  const g = ownerOk(d); if (g) return g;
  const s = load(d), id = String(body && body.id || ''), i = s.pending.findIndex((p) => p.id === id);
  if (i < 0) return out(404, { error: 'not_found' });
  const action = body && body.action; if (!['accept', 'discard'].includes(action)) return out(400, { error: 'action' });
  const [p] = s.pending.splice(i, 1);
  if (action === 'accept') { const { state, tries, nextAt, lastResult, unverifiedAt, ...base } = p; void state; void tries; void nextAt; void lastResult; void unverifiedAt; s.messages.push({ ...base, callId: '', from: '', complete: true, ownerAccepted: true, read: false }); }
  save(d, s); log(d, { ev: 'tel_pending_' + action });
  return out(200, { ok: true });
}

// ---------- owner ----------
function decide(d, body) {
  const g = ownerOk(d); if (g) return g;
  const s = load(d), c = bodyCall(s, body);
  if (!c || !c.decision) return out(404, { error: 'no_decision' });
  const dec = c.decision;
  if (String(body && body.decision_id || '') !== dec.id) return out(409, { error: 'stale_decision' });
  if (['ended', 'rejected', 'message_taken'].includes(c.state)) return out(409, { error: 'call_ended' }); // caller hung up first
  if (dec.state !== 'pending') return out(409, { error: 'already_decided', state: dec.state });
  if (d.now > dec.expiresAt) { dec.state = 'timeout'; save(d, s); return out(410, { error: 'expired' }); }
  const action = body && body.action;
  if (!['approve', 'decline', 'message'].includes(action)) return out(400, { error: 'action' });
  dec.state = action === 'approve' ? 'approved' : action === 'decline' ? 'declined' : 'message';
  dec.decidedAt = d.now;
  save(d, s); log(d, { ev: 'tel_decision', action });
  return out(200, { ok: true, state: dec.state });
}

// ---------- outbound dialing (owner only; v3.9) ----------
// Maya never dials by herself and never on a caller's say-so: the ONLY way a call is placed is dialConfirm, which needs the owner's
// gateway secret + same origin (no agent or caller has either) and a single-use approval bound to the exact number and valid 2 minutes.
// Gates: service switch (tel-on) AND the separate outbound switch (tel-out-on); both absent = OFF. Limits: dials per day, monthly
// budgets (overall + outbound), one call at a time, no second dial to the same number within 10 minutes. The call's length is capped by
// the outbound agent's own max duration at ElevenLabs. An unclear provider answer is "unknown": never retried automatically.
function outOff(d) { try { return typeof d.outKilled === 'function' ? !!d.outKilled() : true; } catch { return true; } }
function outCfg(d) {
  try {
    const raw = typeof d.readOutboundCfg === 'function' ? d.readOutboundCfg() : null, j = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (j && /^agent_[A-Za-z0-9]{8,64}$/.test(String(j.agentId || '')) && /^phnum_[A-Za-z0-9]{8,64}$/.test(String(j.agentPhoneNumberId || ''))) return { agentId: j.agentId, agentPhoneNumberId: j.agentPhoneNumberId };
  } catch { /* unreadable = not configured */ }
  return null;
}
const adapterCaps = (d) => { try { return (d.adapter && d.adapter.capabilities && d.adapter.capabilities()) || {}; } catch { return {}; } };
const canPlace = (d) => !!adapterCaps(d).outbound || !!outCfg(d);
// ElevenLabs SIP-trunk outbound call. The purpose is masked and capped; only the dial target and two plain variables are sent.
async function elevenSipOutbound(d, a) {
  const cfg = outCfg(d); if (!cfg) return { ok: false };
  let key = ''; try { key = String(d.readElevenKey() || '').trim(); } catch { key = ''; }
  if (!key) return { ok: false };
  const f = d.fetch || globalThis.fetch, ctrl = typeof AbortController === 'function' ? new AbortController() : null, t = ctrl ? setTimeout(() => ctrl.abort(), 45000) : null;
  try {
    const r = await f('https://api.elevenlabs.io/v1/convai/sip-trunk/outbound-call', {
      method: 'POST', headers: { 'xi-api-key': key, 'Content-Type': 'application/json' }, signal: ctrl ? ctrl.signal : undefined,
      body: JSON.stringify({ agent_id: cfg.agentId, agent_phone_number_id: cfg.agentPhoneNumberId, to_number: a.to, conversation_initiation_client_data: { dynamic_variables: { call_purpose: maskText(String(a.purpose || '')).slice(0, 300), recipient_name: String(a.name || '').slice(0, 80) } } }),
    });
    if (!r.ok) return { ok: false };
    const j = await r.json();
    if (!j || j.success === false) return { ok: false };
    const id = String(j.conversation_id || ''); // success without an id: the call may exist, so it is "unknown", not "failed"
    return id ? { ok: true, callId: id } : { ok: false, unknown: true };
  } finally { if (t) clearTimeout(t); }
}
const NAME_NOISE = /[֑-ׇ"'׳״.,!?]/g;
const normName = (x) => String(x || '').normalize('NFC').replace(NAME_NOISE, '').replace(/\s+/g, ' ').trim().toLowerCase();
const DIAL_CMD = /^(?:(?:היי|הי)\s+)?(?:מאיה[,\s]+)?(?:תתקשרי|תתקשר|התקשרי|התקשר|תחייגי|תחייג|חייגי|חייג|תצלצלי|תצלצל|צלצלי|צלצל)\s+(?:אל\s+)?(.+)$/u;
const PHONE_RUN = /\+?\d[\d\s\-().]{6,}\d/;
// "מאיה, תתקשרי לדני" -> {kind:'name', value:'דני'}; "תחייגי למספר 050-1234567" -> {kind:'number', value:'050-1234567'}; anything else -> null.
function parseDialCommand(text) {
  const t = String(text || '').normalize('NFC').trim().slice(0, 200).replace(/\s*(?:בבקשה|בבקשה רבה)\s*[.!]?$/u, '').trim();
  const m = t.match(DIAL_CMD); if (!m) return null;
  let rest = m[1].trim();
  const num = rest.match(PHONE_RUN); if (num) return { kind: 'number', value: num[0].trim() };
  if (/^ל?מספר(?=\s|$)/u.test(rest)) return null; // "to a number" without a number
  if (/^ל/.test(rest)) rest = rest.slice(1); // the Hebrew preposition ל attached to the name
  rest = rest.trim(); return rest ? { kind: 'name', value: rest } : null;
}
// Finds who to call. Read-only: nothing is stored, nothing is dialed. Duplicate names are never guessed: the caller gets the choices.
function dialResolve(d, body) {
  const g = ownerOk(d); if (g) return g;
  const s = load(d), ctOf = (n) => contactOf(s, n);
  const fromNumber = (n, raw) => { const to = e164(n); if (!to) return out(200, { status: 'invalid_number' }); const ct = ctOf(to); if (ct && ct.kind === 'blocked') return out(200, { status: 'blocked', name: ct.name || '' }); return out(200, { status: 'number', to, name: ct ? ct.name : '', known: !!ct }); };
  if (body && body.number) return fromNumber(body.number);
  const cmd = body && body.name ? { kind: 'name', value: String(body.name).slice(0, 80) } : parseDialCommand(body && body.text);
  if (!cmd) return out(200, { status: 'unrecognized' });
  if (cmd.kind === 'number') return fromNumber(cmd.value);
  const q = normName(cmd.value), qt = q.split(' ').filter(Boolean); if (!qt.length) return out(200, { status: 'unrecognized' });
  const list = s.contacts.map((c) => ({ c, n: normName(c.name) })).filter((x) => x.n);
  let hit = list.filter((x) => x.n === q);
  if (!hit.length) hit = list.filter((x) => { const w = x.n.split(' '); return qt.every((t) => w.includes(t)); });
  if (!hit.length) hit = list.filter((x) => { const w = x.n.split(' '); return qt.every((t) => w.some((u) => u.startsWith(t))); });
  const ok = hit.filter((x) => x.c.kind !== 'blocked'), blocked = hit.filter((x) => x.c.kind === 'blocked');
  if (!ok.length) return out(200, blocked.length ? { status: 'blocked', name: blocked[0].c.name || '' } : { status: 'none', name: cmd.value });
  if (ok.length === 1) return out(200, { status: 'ok', to: e164(ok[0].c.number), name: ok[0].c.name, known: true });
  return out(200, { status: 'ambiguous', options: ok.slice(0, 6).map((x) => ({ to: e164(x.c.number), name: x.c.name })) });
}
// Budget guard that does not wait for the provider's final cost: every dial that is not settled yet reserves outCallReserveUsd.
function reservedUsd(s, now) { return Object.values(s.dials || {}).filter((x) => ['dialing', 'placed', 'unknown'].includes(x.state) && !x.settled && now - (x.dialedAt || 0) < 86400000).length * LIMITS.outCallReserveUsd; }
function budgetLeft(s, now) { const r = reservedUsd(s, now); return s.usage.costMonthUsd + r + LIMITS.outCallReserveUsd <= LIMITS.monthlyBudgetUsd && (s.usage.outCostMonthUsd || 0) + r + LIMITS.outCallReserveUsd <= LIMITS.outMonthlyBudgetUsd; }
// The call length is enforced by the outbound agent's own max duration at ElevenLabs (SIP has no server hang-up). Before every dial the
// server READS that setting and refuses unless it is a number within the limit: unreadable, missing or too long = no call (fail closed).
async function verifyOutboundDuration(d) {
  const cfg = outCfg(d); if (!cfg) return false;
  let key = ''; try { key = String(d.readElevenKey() || '').trim(); } catch { return false; }
  if (!key) return false;
  const f = d.fetch || globalThis.fetch, ctrl = typeof AbortController === 'function' ? new AbortController() : null, t = ctrl ? setTimeout(() => ctrl.abort(), 15000) : null;
  try {
    const r = await f('https://api.elevenlabs.io/v1/convai/agents/' + encodeURIComponent(cfg.agentId), { headers: { 'xi-api-key': key }, signal: ctrl ? ctrl.signal : undefined });
    if (!r.ok) return false;
    const j = await r.json(), m = Number(j && j.conversation_config && j.conversation_config.conversation && j.conversation_config.conversation.max_duration_seconds);
    return Number.isFinite(m) && m > 0 && m <= LIMITS.maxCallSec;
  } catch { return false; } finally { if (t) clearTimeout(t); }
}
function dialRequest(d, body) {
  const g = ownerOk(d); if (g) return g;
  if (isOff(d)) return out(503, { error: 'disabled' });
  if (outOff(d)) return out(503, { error: 'outbound_disabled' });
  const s = load(d), to = e164(body && body.to);
  if (!to) return out(400, { error: 'number' });
  const maya = e164(s.settings.mayaNumber);
  if (to === maya) return out(400, { error: 'loop_dial_self' });
  const ct = contactOf(s, to); if (ct && ct.kind === 'blocked') return out(403, { error: 'blocked_number' });
  if (!canPlace(d)) return out(409, { error: 'outbound_not_configured' });
  if (s.usage.dialsToday >= LIMITS.dialsPerDay) return out(429, { error: 'dial_limit' });
  if (!budgetLeft(s, d.now)) return out(429, { error: 'budget' });
  const id = crypto.randomUUID();
  s.dials[id] = { id, toHash: sha(to), to, name: ct ? String(ct.name || '').slice(0, 80) : '', purpose: maskText(String((body && body.purpose) || '').slice(0, 300)), createdAt: d.now, expiresAt: d.now + LIMITS.dialApprovalTtlMs, state: 'awaiting_confirm' };
  save(d, s);
  return out(200, { approval_id: id, to, name: ct ? ct.name || '' : '', known: !!ct, expires_in: LIMITS.dialApprovalTtlMs / 1000 });
}
async function dialConfirm(d, body) {
  const g = ownerOk(d); if (g) return g;
  if (isOff(d)) return out(503, { error: 'disabled' });
  if (outOff(d)) return out(503, { error: 'outbound_disabled' });
  const s = load(d), a = s.dials[String(body && body.approval_id || '')];
  if (!a) return out(404, { error: 'no_approval' });
  if (a.state !== 'awaiting_confirm') return out(409, { error: 'used' });
  if (d.now > a.expiresAt) { a.state = 'expired'; save(d, s); return out(410, { error: 'expired' }); }
  if (sha(e164(body && body.to)) !== a.toHash) return out(409, { error: 'number_mismatch' });
  if (!canPlace(d)) return out(409, { error: 'outbound_not_configured' });
  if (s.usage.dialsToday >= LIMITS.dialsPerDay) return out(429, { error: 'dial_limit' });
  if (!budgetLeft(s, d.now)) return out(429, { error: 'budget' });
  if (active(s).length >= LIMITS.maxConcurrent) return out(409, { error: 'busy' });
  if (!adapterCaps(d).outbound && !(await verifyOutboundDuration(d))) return out(409, { error: 'duration_unverified' });
  if (Object.values(s.dials).some((x) => x.id !== a.id && x.toHash === a.toHash && ['dialing', 'placed', 'unknown'].includes(x.state) && d.now - (x.dialedAt || 0) < LIMITS.redialGuardMs)) return out(409, { error: 'recent_dial' });
  { const f2 = load(d), a3 = f2.dials[a.id]; // the verification above awaited: decide again on the CURRENT state
    if (!a3 || a3.state !== 'awaiting_confirm') return out(409, { error: 'used' });
    if (f2.usage.dialsToday >= LIMITS.dialsPerDay) return out(429, { error: 'dial_limit' });
    if (!budgetLeft(f2, d.now)) return out(429, { error: 'budget' });
    if (active(f2).length >= LIMITS.maxConcurrent) return out(409, { error: 'busy' });
    a3.state = 'dialing'; a3.dialedAt = d.now; f2.usage.dialsToday += 1; save(d, f2); } // consume BEFORE the provider call: a double click cannot dial twice
  let r = null, threw = false;
  try { r = adapterCaps(d).outbound ? await d.adapter.dial({ to: a.to, purpose: a.purpose, name: a.name }) : await elevenSipOutbound(d, a); } catch { threw = true; }
  const s2 = load(d), a2 = s2.dials[a.id] || a; // the state may have changed while the provider call was open
  if (threw || (r && r.unknown)) { a2.state = 'unknown'; save(d, s2); log(d, { ev: 'tel_dial_unknown' }); return out(502, { error: 'provider_unknown' }); }
  if (!r || !r.ok || !r.callId) { a2.state = 'failed'; save(d, s2); return out(502, { error: 'provider' }); }
  a2.state = 'placed'; a2.callId = r.callId;
  s2.calls[r.callId] = { id: r.callId, to: a2.to, from: e164(s2.settings.mayaNumber), kind: 'outbound', contactName: a2.name || '', state: 'outbound', startedAt: d.now, transfers: 0, reason: a2.purpose };
  save(d, s2); log(d, { ev: 'tel_dial' });
  return out(200, { ok: true, call_id: r.callId });
}
// The outbound switch (file data/tel-out-on, absent = OFF). OFF always works; ON needs Maya's number and a way to place calls.
function setOutSwitch(d, body) {
  const g = ownerOk(d); if (g) return g;
  const on = body && body.on === true;
  if (on) { const s = load(d); if (!e164(s.settings.mayaNumber) || !canPlace(d)) return out(409, { error: 'not_configured' }); }
  try { d.setOutSwitch(on); } catch { return out(500, { error: 'switch' }); }
  log(d, { ev: 'tel_out_switch', on }); return out(200, { ok: true, enabled: on });
}

// ---------- backup message (take_message failed or was never called) ----------
// Source: the phone agent's post-call analysis (data collection fields). Nothing is guessed: missing fields stay empty,
// urgency is "high" only if the analysis said so, and a message without a subject AND a callback number is stored as
// incomplete ("לבדיקה"), never as a normal message. No speech from the caller = no message and no alert.
const DC_FIELDS = { name: 'caller_name', subject: 'subject', callback: 'callback_number', urgency: 'urgency', text: 'details' };
function dcValue(data, key) {
  const r = data && data.analysis && data.analysis.data_collection_results && data.analysis.data_collection_results[key];
  const v = r && typeof r === 'object' ? r.value : r;
  return v === null || v === undefined ? '' : String(v).trim();
}
function recoverMessage(d, s, c, data) {
  const userSpoke = Array.isArray(data.transcript) && data.transcript.some((t) => t && t.role === 'user' && String(t.message || '').trim());
  if (!userSpoke) return null;
  const subject = maskText(dcValue(data, DC_FIELDS.subject).slice(0, 300)), summary = maskText(String((data.analysis && data.analysis.transcript_summary) || '').slice(0, 2000));
  if (!subject && !summary) { c.messageLost = true; healthEvent(d, s, 'message_lost'); return null; }
  const urg = dcValue(data, DC_FIELDS.urgency).toLowerCase();
  const callback = e164(dcValue(data, DC_FIELDS.callback)) || c.from || '';
  const m = { id: crypto.randomUUID(), callId: c.id, at: d.now, from: c.from || '', name: maskText(dcValue(data, DC_FIELDS.name).slice(0, 80)),
    callback, subject, urgency: ['low', 'normal', 'high'].includes(urg) ? urg : 'normal',
    text: maskText((dcValue(data, DC_FIELDS.text) || summary).slice(0, 2000)), read: false, source: 'post_call', complete: !!(subject && callback) };
  const tri = triageOff(d) ? null : applyTriage(m, { urgency: m.urgency }, 'phone');
  s.messages.push(m); c.messageId = m.id; c.recovered = true;
  log(d, { ev: 'tel_message_recovered', complete: m.complete });
  const notify = tri ? triageNotify(d, s, m, c.kind === 'vip') : s.settings.messageNotify === 'all' || m.urgency === 'high' || c.kind === 'vip';
  if (notify) Promise.resolve().then(() => d.push({ title: '✉️ הודעה' + (m.complete ? '' : ' (לבדיקה)') + ' מ' + (m.name || 'מתקשר'), body: m.subject || 'הודעה ששוחזרה מסיכום השיחה', url: '/telephony?msg=' + m.id, tag: 'telmsg-' + m.id, source: 'telephony' })).catch(() => {});
  return m;
}

// ---------- v3.7 triage: category / urgency / action for messages ----------
// Pure rules, NO AI call, NO cost. Own switch (d.triageKilled, file data/tel-triage-on, absent = OFF): OFF means every function below is
// skipped and messages are stored and notified exactly as in v3.6.1 (the extra fields of older messages are simply ignored).
// Category and urgency are SEPARATE: category = what the message is about (personal / work / support / message / spam); urgency = how fast the
// owner must act (low / normal / high). "Urgent" is never a category.
// Urgency comes from the CONTENT (meaning, negation, context), not from the caller's claim alone; automatic values can only be raised by content,
// and a manual change by the owner ALWAYS wins and is never overwritten (m.manual).
// The caller's phone number is never a means of identification: nothing here (category, urgency, notification) trusts a number, a contact name or a
// VIP mark as proof of who is calling. A VIP mark only keeps its old meaning "notify me", and it is subject to the same daily push cap.
const TRIAGE_CATS = Object.freeze(['personal', 'work', 'support', 'message', 'spam']);
const TRIAGE_ACTIONS = Object.freeze(['callback', 'reply', 'review', 'info']);
const TRIAGE_URG = Object.freeze(['low', 'normal', 'high']);
const TRIAGE = Object.freeze({ pushPerDay: 15, pushPerHour: 5, digestEveryMs: 3600000, textMax: 2600 });
// Optional AI refinement: NOT active. Needs d.triageAi (no server dependency provides it) AND its own switch d.triageAiOn() (file data/tel-triage-ai-on, absent = OFF).
// It can only RAISE urgency or refine a plain "message" category; never marks spam, never lowers, never touches a manual value, own daily and USD caps.
const TRIAGE_AI = Object.freeze({ perDay: 20, capUsd: 0.05, estUsd: 0.002 });
const triageOff = (d) => { try { return typeof d.triageKilled !== 'function' || !!d.triageKilled(); } catch { return true; } };
const trNorm = (t) => String(t || '').normalize('NFKC').replace(/[֑-ׇ]/g, '').replace(/[׳’`´]/g, "'").replace(/[״“”]/g, '"').toLowerCase().replace(/\s+/g, ' ');

// Evidence of urgency. strong = enough alone; weak = needs a second, different weak signal or an explicit claim. Every pattern is
// checked per clause, and dropped when negated, hypothetical, hedged, about a topic (an article, a movie), in the distant past, or resolved.
const UR_STRONG = [
  ['life', hw('פיקוח\\s+נפש|סכנת\\s+חיים|מסכן\\s+(?:את\\s+)?חיים|מצב\\s+חירום|חירום|אמבולנס|התקף\\s+לב|איבד(?:ה|ו)?\\s+הכרה|התעלף(?:ה)?|לא\\s+נושמ(?:ת|ים)?|מאיים\\s+להתאבד')],
  ['injury', hw('נפצע(?:ה|ו|תי|ת)?|פצוע(?:ה|ים)?|נפגע(?:ה|ו)?\\s+(?:קשה|בתאונה|ברכב)|תאונת\\s+דרכים|תאונה|דקירה|דקרו|ירו')],
  ['fire_flood', hw('שריפה|שריפות|שרפה|דליפת\\s+גז|ריח\\s+גז|הצפה|פריצה\\s+(?:לבית|לדירה|לרכב)|פרצו|פורצים')],
  ['hospital_now', '(?<![' + HEB + '])(?:אני|אנחנו|אנו|הוא|היא|אבא|אמא|אימא|אחי|אחותי|אשתי|בעלי|הילד|הילדה)\\s+(?:נמצא(?:ת|ים)?\\s+|הגענו\\s+|הגיע(?:ה)?\\s+|הובא(?:ה)?\\s+|בדרך\\s+)?(?:ב|ל)(?:בית\\s+(?:ה)?חולים|מיון|חדר\\s+(?:ה)?מיון)(?![' + HEB + '])|' + hw('אושפז(?:ה|ו)?|מאושפז(?:ת|ים)?')],
  ['system_down', hw('(?:השרת|האתר|המערכת|האפליקציה|הדומיין|בסיס\\s+הנתונים|הפרודקשן)\\s+(?:נפל|נפלה|קרס|קרסה|למטה)|(?:נפל|קרס)\\s+(?:ה)?(?:שרת|אתר|מערכת|פרודקשן)|פרודקשן\\s+למטה')],
  ['arrest', hw('נעצר(?:ה|תי)?|עצרו\\s+אות(?:י|ו|ה)|מעצר')],
  ['child_missing', hw('(?:הילד|הילדה|הבן|הבת)\\s+(?:נעלם|נעלמה|אבד|אבדה)|ילד\\s+נעלם')],
];
const UR_WEAK = [
  ['hospital', hw('בית\\s+(?:ה)?חולים|מיון|מד"א|מדא')],
  ['police', hw('משטרה|שוטר|שוטרים|חקירה|זימון\\s+לחקירה|בית\\s+(?:ה)?משפט')],
  ['deadline', hw('(?:עד|תוך)\\s+(?:הערב|היום|הבוקר|הצהריים|שעה|שעתיים|חצי\\s+שעה|\\d+\\s+(?:דקות|שעות))|עד\\s+סוף\\s+(?:ה)?יום|הדדליין\\s+(?:היום|מחר)|המועד\\s+(?:האחרון\\s+)?(?:הוא\\s+)?(?:היום|מחר)|פג\\s+תוקף')],
  ['immediate', hw('עכשיו|כרגע|ברגע\\s+זה|באופן\\s+מיידי|מיד')],
  ['theft', hw('גנבו|נגנב(?:ה)?|שדדו|איומים|מאיים')],
  ['money_risk', hw('עיקול|הוצאה\\s+לפועל|החשבון\\s+נחסם|נפרץ|נפרצה|הונאה|הונו\\s+אותי')],
];
const UR_CLAIM = hw('דחוף|דחופה|דחופים|בדחיפות|בהול|בהולה|חשוב\\s+מאוד|ממש\\s+חשוב|לא\\s+יכול(?:ה)?\\s+לחכות');
const UR_LOW = new RegExp('אין\\s+(?:שום\\s+)?(?:לחץ|בהילות|דחיפות|מהירות)|בלי\\s+לחץ|כשיהיה\\s+לך\\s+זמן|כשתוכל|כשנוח\\s+לך|לא\\s+חייב(?:ת)?\\s+להיות\\s+(?:היום|מיד)|לידיעה\\s+בלבד|סתם\\s+לעדכן|לא\\s+(?:דחוף|בהול|מיידי)|אין\\s+שום\\s+דבר\\s+דחוף');
const UR_NEG = /(?:^|\s)(?:לא|אין|אינו|אינה|אינם|אינן|בלי|ללא|שום|אל|אף|כמעט|אולי|ייתכן|נדמה|חשבתי|פחדתי|הלוואי|נניח|אם|במקרה|למקרה|אילו|חששתי)((?:\s+\S+){0,3})\s*$/;
const UR_NEG_STOP = /(?:^|\s)(?:כי|בגלל|מפני|שכן|אז)(?:\s|$)/;
const UR_NEG_AFTER = /^\s*(?:לא\s+(?:היה|היתה|הייתה|קרה|קרתה)|בכלל\s+לא|כבר\s+לא)/;
const UR_TOPIC = new RegExp(hw('מאמר|כתבה|סרט|סדרה|פרויקט\\s+על|מחקר|הרצאה|תחקיר|משחק|תרגיל|סימולציה|ספר|פודקאסט|קורס|ידיעה'));
const UR_PAST = /לפני\s+(?:\S+\s+)?(?:שנה|שנים|חודשים|חודש|שבועות|שבוע)|שנה\s+שעברה|בעבר|בילדות|\bפעם\b/;
const UR_RESOLVED = /אין\s+נפגעים|אף\s+אחד\s+לא\s+נפגע|הכ(?:ו)?ל\s+בסדר|הסתדר(?:ה)?|טופל(?:ה)?|נפתר(?:ה)?|בוטל(?:ה)?|אין\s+צורך|אין\s+בעיה|לא\s+חמור|שום\s+דבר\s+חמור|שלום\s+ושלמה|חזר\s+לעבוד|עובד\s+שוב|חזר\s+לפעול/;

const SPAM_MARKS = [
  ['promo', hw('מבצע|הטבה|הנחה\\s+(?:מיוחדת|בלעדית)|הצעה\\s+(?:מיוחדת|בלעדית|משתלמת)|הצעה\\s+לזמן\\s+מוגבל|בלעדי')],
  ['prize', hw('זכית|זכאי(?:ם)?\\s+ל|הגרלה|פרס\\s+כספי|מתנה\\s+חינם')],
  ['finance', hw('הלוואה|הלוואות|ריבית\\s+(?:נמוכה|מיוחדת)|גיוס\\s+הון|השקעה\\s+(?:בטוחה|מובטחת)|תשואה\\s+מובטחת|קריפטו|הלוואה')],
  ['survey', hw('סקר|שאלון|סקר\\s+שביעות\\s+רצון')],
  ['telemarketing', hw('נציג(?:ת)?\\s+(?:מכירות|שיווק)|חברת\\s+(?:ביטוח|סלולר|חשמל|תקשורת|אינטרנט)|חבילת\\s+(?:סלולר|גלישה|אינטרנט)|מעבר\\s+ספק|שיחת\\s+שיווק|קמפיין')],
  ['pitch', hw('אנחנו\\s+(?:מציעים|מזמינים)|רציתי\\s+להציע\\s+לך|הזדמנות\\s+(?:אחרונה|מיוחדת|חד\\s+פעמית)|רק\\s+היום|אל\\s+תפספס')],
  ['robocall', hw('הודעה\\s+מוקלטת|(?:לחץ|הקש)\\s+\\d')],
];
const CAT_MARKS = {
  support: hw('תקלה|תקלות|לא\\s+עובד(?:ת)?|לא\\s+נטען|שגיאה|באג|להתחבר|התחברות|נתקע|קרס|תמיכה|עזרה\\s+טכנית|איפוס\\s+סיסמה'),
  work: hw('פגישה|לקוח|לקוחה|הצעת\\s+מחיר|פרויקט|חשבונית|ספק|משרה|ראיון|חוזה|עסק|שותפות|הזמנה|משלוח|סטארט?אפ|חברה|מנהל'),
  personal: hw('אמא|אימא|אבא|אחי|אחותי|סבתא|סבא|דוד|דודה|בן\\s+זוג|בת\\s+זוג|אשתי|בעלי|הילד|הילדה|יום\\s+הולדת|חתונה|ארוחה|סוף\\s+שבוע|שבת|משפחה|חבר\\s+שלך|חבר\\s+שלי'),
};

// Splits into clauses at sentence marks, commas and contrast words; a clause that follows "but" is independent of the one before it.
function trClauses(text) {
  const out = [];
  for (const seg of trNorm(text).split(/[.!?;\n]+|,/)) {
    const parts = seg.split(/\s(?:אבל|אך|אולם)\s/);
    parts.forEach((p, i) => { const t = p.trim(); if (t) out.push({ t, but: i > 0 }); });
  }
  return out;
}
function trNegated(clause, idx, len) {
  const before = clause.slice(0, idx), after = clause.slice(idx + len);
  const m = UR_NEG.exec(before);
  if (m && !UR_NEG_STOP.test(m[1] || '')) return true;
  return UR_NEG_AFTER.test(after);
}
// Reads the meaning of the message text. Returns evidence codes only (never text).
function analyzeText(text) {
  const clauses = trClauses(String(text || '').slice(0, TRIAGE.textMax));
  const ev = [], resolvedAt = new Set(); let claim = false, claimNeg = false, lowHint = false, discarded = 0, salesClaim = false, spamHits = 0;
  const spam = new Set();
  clauses.forEach((c, i) => {
    if (UR_RESOLVED.test(c.t)) resolvedAt.add(i);
    if (UR_LOW.test(c.t)) lowHint = true;
    for (const [id, src] of SPAM_MARKS) { const n = (c.t.match(new RegExp(src, 'g')) || []).length; if (n) { spam.add(id); spamHits += n; } }
    const skip = UR_TOPIC.test(c.t) || UR_PAST.test(c.t);
    for (const [kind, list] of [['strong', UR_STRONG], ['weak', UR_WEAK]]) for (const [id, src] of list) {
      const m = new RegExp(src).exec(c.t); if (!m) continue;
      if (skip || trNegated(c.t, m.index, m[0].length)) { discarded++; continue; }
      ev.push({ id, kind, i, but: c.but });
    }
    const cm = new RegExp(UR_CLAIM).exec(c.t);
    if (cm) {
      const sales = SPAM_MARKS.some(([, src]) => new RegExp(src).test(c.t));
      if (sales) { discarded++; salesClaim = true; } else if (trNegated(c.t, cm.index, cm[0].length)) { claimNeg = true; lowHint = true; } else claim = true;
    }
  });
  // "all is fine / handled" in the same clause or the next one cancels the event it describes ("the server fell, but it works again");
  // in the previous clause it cancels it only when this clause is not a contrast ("all is fine, but I was injured" stays urgent).
  const live = ev.filter((e) => !(resolvedAt.has(e.i) || resolvedAt.has(e.i + 1) || (!e.but && resolvedAt.has(e.i - 1))));
  const resolved = live.length < ev.length;
  const strong = [...new Set(live.filter((e) => e.kind === 'strong').map((e) => e.id))];
  const weak = [...new Set(live.filter((e) => e.kind === 'weak').map((e) => e.id))];
  return { strong, weak, claim, claimNeg, lowHint, resolved, discarded, salesClaim, spam: [...spam], spamHits };
}
// Urgency = content first. A claim ("it is urgent") counts only when it is not negated and not part of a sales pitch.
function decideUrgency(a, declared, category) {
  const reasons = [...a.strong.map((x) => 'c:' + x), ...a.weak.map((x) => 'w:' + x)];
  if (a.strong.length || a.weak.length >= 2) return { urgency: 'high', source: 'content', reasons };
  const claim = (a.claim || declared === 'high') && !a.claimNeg && !a.lowHint && !a.salesClaim && category !== 'spam';
  if (a.weak.length === 1 && claim) return { urgency: 'high', source: 'content', reasons: [...reasons, 'claim'] };
  if (claim) return { urgency: 'high', source: 'claimed', reasons: ['claim'] };
  if (a.weak.length === 1) return { urgency: 'normal', source: 'weak', reasons };
  if (a.lowHint || declared === 'low') return { urgency: 'low', source: 'low_hint', reasons: a.resolved ? ['resolved'] : [] };
  return { urgency: 'normal', source: 'default', reasons: a.resolved ? ['resolved'] : [] };
}
function deriveCategory(a, text) {
  const t = trNorm(text);
  if ((a.spam.length >= 2 || a.spamHits >= 2) && !a.strong.length && a.weak.length < 2) return 'spam';
  let best = '', bn = 0;
  for (const k of ['support', 'work', 'personal']) { const n = (t.match(new RegExp(CAT_MARKS[k], 'g')) || []).length; if (n > bn) { bn = n; best = k; } }
  return best || 'message';
}
function deriveAction(category, urgency, hasCallback) {
  if (category === 'spam') return 'info';
  if (urgency === 'high') return hasCallback ? 'callback' : 'review';
  if (category === 'support') return 'review';
  return hasCallback ? 'callback' : 'info';
}
// Applies triage to a freshly built message m (before it is stored). input = the tool body (the agent's own proposal for category / urgency / action).
function applyTriage(m, input, src) {
  const text = [m.subject, m.text].filter(Boolean).join('. ');
  const a = analyzeText(text);
  const inCat = String((input && input.category) || '').toLowerCase(), inAct = String((input && input.action) || '').toLowerCase();
  const declared = ['low', 'normal', 'high'].includes(input && input.urgency) ? input.urgency : '';
  let category, catBy;
  const agentCat = TRIAGE_CATS.includes(inCat) ? inCat : '';
  if (agentCat) { category = agentCat; catBy = 'agent'; } else { category = deriveCategory(a, text); catBy = 'server'; }
  if (category === 'message' && catBy === 'agent') { const dc = deriveCategory(a, text); if (dc === 'spam') { category = 'spam'; catBy = 'server'; } }
  const u = decideUrgency(a, declared, category);
  // A message with real urgent evidence is never filed as spam, whoever proposed it (it stays visible and notifies).
  if (category === 'spam' && u.source === 'content') category = deriveCategory({ ...a, spam: [] }, text);
  const urg = category === 'spam' ? { urgency: u.urgency === 'high' && u.source !== 'content' ? 'normal' : u.urgency, source: u.source, reasons: u.reasons } : u;
  // Invariant: a spam label can never sit on a high-urgency message (it would be hidden in the collapsed area).
  let spamBlocked = false;
  if (category === 'spam' && urg.urgency === 'high') { category = deriveCategory({ ...a, spam: [], spamHits: 0 }, text); catBy = 'server'; spamBlocked = true; }
  const action = TRIAGE_ACTIONS.includes(inAct) ? inAct : deriveAction(category, urg.urgency, !!m.callback);
  m.category = category; m.urgency = urg.urgency; m.action = action;
  m.triage = { v: 1, src, catBy, urgSource: urg.source, reasons: urg.reasons.slice(0, 8), resolved: !!a.resolved, autoCategory: category, autoUrgency: urg.urgency, autoAction: action, catInvalid: !!inCat && !agentCat, spamBlocked };
  return m;
}
// Push decision for a triaged message. Spam never notifies. Real content urgency always notifies (never silenced by the cap); every other push
// (a claim, a VIP mark, the "all messages" setting) shares a cap of 5 an hour and 15 a day, so a stranger who types "urgent" in every call cannot flood the owner.
// The counters live in the state file (s.triageMem), so a server restart does not reset them. Old versions keep the unknown key as it is.
function _resetTriageMemory() {} // kept for the tests; nothing in memory any more
function triageMem(s) {
  const t = s.triageMem && typeof s.triageMem === 'object' ? s.triageMem : (s.triageMem = {});
  if (!Array.isArray(t.pushes)) t.pushes = [];
  t.pushes = t.pushes.filter((x) => Number.isFinite(x)).slice(-100);
  t.held = Number.isFinite(t.held) && t.held > 0 ? Math.min(t.held, 100000) : 0; t.digestAt = Number.isFinite(t.digestAt) ? t.digestAt : 0;
  return t;
}
// Held-back pushes lose nothing (messages are stored); ONE summary push, at most one an hour, says how many came without their own push.
function triageDigest(d, t) {
  if (!t.held) return;
  if (!t.digestAt) { t.digestAt = d.now; return; } // the hour starts at the first held-back push
  if (d.now - t.digestAt < TRIAGE.digestEveryMs) return;
  const n = t.held; t.held = 0; t.digestAt = 0;
  Promise.resolve().then(() => d.push({ title: '✉️ הודעות נוספות ממתינות', body: n + ' הודעות נוספות התקבלו בלי התראה נפרדת (הגבלה נגד הצפה). הן שמורות במסך ההודעות.', url: '/telephony', tag: 'telmsg-digest', source: 'telephony' })).catch(() => {});
}
function triageNotify(d, s, m, vip) {
  if (m.category === 'spam') return false;
  const strong = m.urgency === 'high' && m.triage && m.triage.urgSource === 'content';
  if (strong) return true;
  const want = s.settings.messageNotify === 'all' || m.urgency === 'high' || vip;
  if (!want) return false;
  const t = triageMem(s); t.pushes = t.pushes.filter((x) => d.now - x < 86400000);
  let ok = true;
  if (t.pushes.length >= TRIAGE.pushPerDay || t.pushes.filter((x) => d.now - x < 3600000).length >= TRIAGE.pushPerHour) { log(d, { ev: 'tel_triage_push_capped' }); t.held += 1; triageDigest(d, t); ok = false; } else t.pushes.push(d.now);
  save(d, s); // persisted at once: a restart right after cannot hand out a fresh allowance
  return ok;
}
const TRIAGE_RANK = { low: 0, normal: 1, high: 2 };
const triageAiOff = (d) => { try { return triageOff(d) || typeof d.triageAi !== 'function' || typeof d.triageAiOn !== 'function' || !d.triageAiOn(); } catch { return true; } };
function triageAiKick(d, id) { if (triageAiOff(d)) return; setImmediate(() => { triageAiRefine(d, id).catch(() => {}); }); }
async function triageAiRefine(d, id) {
  if (triageAiOff(d)) return false;
  let s = load(d); const m0 = s.messages.find((x) => x.id === id); if (!m0 || !m0.triage) return false;
  if ((s.usage.triageAiToday || 0) >= TRIAGE_AI.perDay || (s.usage.triageAiCostToday || 0) + TRIAGE_AI.estUsd > TRIAGE_AI.capUsd) { log(d, { ev: 'tel_triage_ai_capped' }); return false; }
  s.usage.triageAiToday = (s.usage.triageAiToday || 0) + 1; s.usage.triageAiCostToday = (s.usage.triageAiCostToday || 0) + TRIAGE_AI.estUsd; save(d, s); // counted BEFORE the call
  let r = null; try { r = await d.triageAi({ subject: m0.subject, text: m0.text }); } catch { r = null; } // only the already masked subject and text
  s = load(d); const m = s.messages.find((x) => x.id === id); if (!m || !m.triage) return false;
  if (r && Number.isFinite(r.costUsd) && r.costUsd >= 0) s.usage.triageAiCostToday = Math.max(0, (s.usage.triageAiCostToday || 0) - TRIAGE_AI.estUsd + r.costUsd);
  const man = m.manual || {}; let raised = false, changed = false;
  if (r && TRIAGE_URG.includes(r.urgency) && !man.urgency && TRIAGE_RANK[r.urgency] > TRIAGE_RANK[m.urgency]) { m.urgency = r.urgency; m.triage.autoUrgency = r.urgency; m.triage.urgSource = 'ai'; changed = true; raised = r.urgency === 'high'; }
  if (r && TRIAGE_CATS.includes(r.category) && r.category !== 'spam' && m.category === 'message' && !man.category && m.triage.catBy === 'server') { m.category = r.category; m.triage.autoCategory = r.category; changed = true; }
  save(d, s);
  if (raised && m.category !== 'spam' && triageNotify(d, s, m, false)) Promise.resolve().then(() => d.push({ title: '✉️ הודעה דחופה', body: m.subject || 'הודעה חדשה', url: '/telephony?msg=' + m.id, tag: 'telmsg-' + m.id, source: 'telephony' })).catch(() => {});
  return changed;
}
// Owner edit: category / urgency / action, or reset to the automatic values. Manual values always win and are never overwritten.
function messageEdit(d, body) {
  const g = ownerOk(d); if (g) return g;
  if (triageOff(d)) return out(503, { error: 'disabled' });
  const s = load(d), id = String((body && body.id) || ''), m = s.messages.find((x) => x.id === id);
  if (!m) return out(404, { error: 'not_found' });
  const b = body || {};
  for (const k of Object.keys(b)) if (!['id', 'category', 'urgency', 'action', 'reset'].includes(k)) return out(400, { error: 'field', field: k });
  if ('category' in b && !TRIAGE_CATS.includes(b.category)) return out(400, { error: 'category' });
  if ('urgency' in b && !TRIAGE_URG.includes(b.urgency)) return out(400, { error: 'urgency' });
  if ('action' in b && !TRIAGE_ACTIONS.includes(b.action)) return out(400, { error: 'action' });
  if (!m.triage) m.triage = { v: 1, src: 'legacy', catBy: 'legacy', urgSource: 'legacy', reasons: [], resolved: false, autoCategory: 'message', autoUrgency: TRIAGE_URG.includes(m.urgency) ? m.urgency : 'normal', autoAction: '', catInvalid: false };
  if (b.reset === true) { m.category = m.triage.autoCategory; m.urgency = m.triage.autoUrgency; m.action = m.triage.autoAction; delete m.manual; }
  else {
    const man = { ...(m.manual || {}), at: d.now };
    for (const k of ['category', 'urgency', 'action']) if (k in b) { m[k] = b[k]; man[k] = true; }
    if (!man.category && !man.urgency && !man.action) return out(400, { error: 'nothing' });
    m.manual = man;
  }
  save(d, s); log(d, { ev: 'tel_triage_edit', reset: b.reset === true });
  return out(200, { ok: true, message: m });
}

// ---------- webhooks ----------
function postCall(d, raw, headers) {
  const v = verifyElevenLabs(d, raw, (headers || {})['elevenlabs-signature']);
  if (!v.ok) { if (v.why !== 'no_secret') noteAuthFail(d); return out(401, { error: v.why }); }
  const s = load(d);
  if (s.seen[v.replayKey]) return out(200, { ok: true, duplicate: true });
  s.seen[v.replayKey] = d.now;
  let j = null; try { j = JSON.parse(raw); } catch { save(d, s); return out(400, { error: 'json' }); }
  const data = (j && j.data) || {};
  const meta = data.metadata || {}, phone = meta.phone_call || {};
  const id = String(phone.call_sid || data.conversation_id || '');
  // The post-call webhook is configured per WORKSPACE: browser voice chats (and any other agent) arrive here too.
  // Only phone conversations of the configured phone agent may create or close a call record (never the browser Maya).
  const known = callOf(s, phone.call_sid) || callOf(s, data.conversation_id);
  const phoneAgent = String(s.settings.phoneAgentId || '');
  const outAgent = (outCfg(d) || {}).agentId || '', fromOutAgent = !!outAgent && String(data.agent_id || '') === outAgent;
  if (!known && (!meta.phone_call || (phoneAgent && String(data.agent_id || '') !== phoneAgent && !fromOutAgent))) { save(d, s); return out(200, { ok: true, ignored: 'not_a_phone_call' }); }
  const c = known || (id ? (s.calls[id] = fromOutAgent ? { id, to: e164(phone.external_number), from: e164(s.settings.mayaNumber), kind: 'outbound', startedAt: d.now, transfers: 0 } : { id, from: e164(phone.external_number), kind: 'unknown', startedAt: d.now, transfers: 0 }) : null);
  if (!c) { save(d, s); return out(200, { ok: true, ignored: true }); }
  // A retried delivery is re-signed with a new timestamp, so the replay key differs: dedupe per call as well,
  // otherwise the cost would be counted twice.
  if (c.postCallAt) { save(d, s); return out(200, { ok: true, duplicate: true }); }
  c.postCallAt = d.now;
  c.state = 'ended'; c.endedAt = d.now;
  c.durationSec = Number(meta.call_duration_secs) || c.durationSec || 0;
  const cost = Number(meta.cost_fiat ?? meta.cost_usd); c.costUsd = Number.isFinite(cost) && cost >= 0 ? cost : (c.costUsd || 0);
  s.usage.costMonthUsd += c.costUsd || 0;
  if (c.kind === 'outbound') { s.usage.outCostMonthUsd = (s.usage.outCostMonthUsd || 0) + (c.costUsd || 0); for (const x of Object.values(s.dials || {})) if (x.callId === c.id) x.settled = true; }
  c.summary = maskText(String((data.analysis && data.analysis.transcript_summary) || '').slice(0, 2000));
  c.transcript = Array.isArray(data.transcript) ? maskTurns(data.transcript.slice(0, 200).map((t) => ({ role: t.role === 'agent' ? 'agent' : 'user', text: String(t.message || '').slice(0, 1000) }))) : [];
  c.conversationId = data.conversation_id || '';
  markOk(d, s, 'post');
  if (!c.messageId && c.kind !== 'outbound') recoverMessage(d, s, c, data);
  save(d, s); log(d, { ev: 'tel_post_call', sec: c.durationSec });
  return out(200, { ok: true });
}
function twilioStatus(d, url, params, headers) {
  const v = verifyTwilio(d, url, params, (headers || {})['x-twilio-signature']);
  if (!v.ok) return out(401, { error: v.why });
  const s = load(d), key = 'tw:' + sha([params.CallSid, params.CallStatus, params.SequenceNumber || ''].join('|'));
  if (s.seen[key]) return out(200, { ok: true, duplicate: true });
  s.seen[key] = d.now;
  const c = callOf(s, params.CallSid);
  if (c && ['completed', 'busy', 'failed', 'no-answer', 'canceled'].includes(params.CallStatus)) { c.state = 'ended'; c.endedAt = c.endedAt || d.now; c.durationSec = Number(params.CallDuration) || c.durationSec || 0; }
  save(d, s); return out(200, { ok: true });
}

// Periodic: purge, and enforce the call-length limit FOR REAL.
//  1st line of defence: the phone agent's own max_duration_seconds in ElevenLabs (configured at the agent; ElevenLabs ends the call).
//  2nd line: this sweeper asks the provider to hang up (Twilio REST "completed"). The call is marked ended ONLY when the provider
//  confirms; a failed hang-up keeps the call active (so the slot is not freed while it may still be running), retries every sweep,
//  and alerts the owner once. Providers without a server-side hang-up rely on the agent limit; the slot is freed only after that
//  limit plus a grace period has certainly passed.
const HANGUP_GRACE_MS = 90000; // slot freed at most 6.5 min after a start whose post-call never came; a later report is still processed
async function sweep(d) {
  const s = load(d);
  const cap = d.adapter && d.adapter.capabilities ? d.adapter.capabilities() : {};
  for (const c of active(s)) {
    const age = d.now - c.startedAt;
    if (age <= LIMITS.maxCallSec * 1000) continue;
    if (cap.serverHangup) {
      let r = null; try { r = await d.adapter.hangup({ callId: c.id }); } catch { r = null; }
      if (r && r.ok) { c.state = 'ended'; c.endedAt = d.now; c.endReason = 'max_duration'; log(d, { ev: 'tel_overrun_hangup' }); continue; }
      c.state = 'overrun'; c.hangupFailures = (c.hangupFailures || 0) + 1; log(d, { ev: 'tel_overrun_hangup_failed', n: c.hangupFailures });
      if (!c.overrunAlerted) { c.overrunAlerted = true; try { await d.push({ title: '⚠️ שיחה חרגה ממגבלת הזמן', body: 'הניתוק האוטומטי נכשל. בדוק בספק הטלפוניה.', url: '/telephony', tag: 'tel-overrun-' + c.id, source: 'telephony' }); } catch { /* logged above */ } }
    } else if (age > LIMITS.maxCallSec * 1000 + HANGUP_GRACE_MS) {
      c.state = 'ended'; c.endedAt = d.now; c.endReason = 'agent_limit'; log(d, { ev: 'tel_overrun_agent_limit' });
      healthEvent(d, s, 'post_call_missing'); // a working post-call webhook would have closed this call long ago
      if (c.kind === 'outbound') { try { await d.push({ title: '⚠️ שיחה יוצאת חרגה ממגבלת הזמן', body: 'בדוק בספק הטלפוניה ובהיסטוריה.', url: '/telephony', tag: 'tel-out-overrun-' + String(c.id).slice(-8) }); } catch { /* alert is best effort */ } }
    }
  }
  if (!isOff(d)) { const r = readiness(d, s); if (!(r.toolToken && r.webhookSecret && r.mayaNumber && r.phoneAgentId)) healthEvent(d, s, 'config_broken'); }
  save(d, s);
  await sweepPending(d).catch(() => {}); // v3.5: pending browser messages (independent of the phone switch)
  return out(200, { ok: true });
}

// ---------- admin ----------
// Health for the admin screen: readiness booleans, last successful webhook per kind, and recent issues (7 days).
function healthView(d, s) {
  const h = s.health || blankHealth(), since = d.now - 7 * 86400000;
  const issues = Object.entries(h.events).filter(([, e]) => e.last >= since).map(([kind, e]) => ({ kind, count: e.count, last: e.last })).sort((a, b) => b.last - a.last);
  return { readiness: readiness(d, s), lastOk: h.lastOk, issues, alertsToday: h.alertDay === dayOf(d.now) ? h.alertsToday : 0 };
}
function overview(d) {
  const g = ownerOk(d, true); if (g) return g;
  const s = load(d); save(d, s);
  const calls = Object.values(s.calls).sort((a, b) => b.startedAt - a.startedAt).map((c) => ({ id: c.id, from: c.from, to: c.to, kind: c.kind, name: c.callerName || c.contactName || '', reason: c.reason || '', state: c.state, startedAt: c.startedAt, durationSec: c.durationSec || 0, costUsd: c.costUsd || 0, summary: c.summary || '', decision: c.decision && c.decision.state === 'pending' && d.now <= c.decision.expiresAt ? { id: c.decision.id, expiresAt: c.decision.expiresAt } : null, transferBlocked: c.transferBlocked || '' }));
  return out(200, { outbound: { enabled: !outOff(d), configured: canPlace(d), monthSpentUsd: Number(((s.usage.outCostMonthUsd || 0)).toFixed(4)), monthlyBudgetUsd: LIMITS.outMonthlyBudgetUsd }, voiceDiag: { enabled: !vdiagOff(d), sessions: Array.isArray(s.vdiag) ? s.vdiag.length : 0 }, triage: { enabled: !triageOff(d) }, history: { enabled: !histOff(d), deleteEnabled: (() => { try { return typeof d.historyDeleteOn === 'function' && !!d.historyDeleteOn(); } catch { return false; } })() }, browserMessages: { enabled: !browserOff(d), agentConfigured: !!s.settings.browserAgentId, pending: s.pending.filter((p) => p.state === 'pending').length, unverified: s.pending.filter((p) => p.state === 'unverified').length }, pendingMessages: s.pending.slice().sort((a, b) => b.at - a.at).map((p) => ({ id: p.id, at: p.at, name: p.name, callback: p.callback, subject: p.subject, urgency: p.urgency, text: p.text, state: p.state, tries: p.tries, nextAt: p.state === 'pending' ? p.nextAt : 0, deleteAt: p.at + LIMITS.retentionDays * 86400000, lastResult: p.lastResult || '' })), enabled: !isOff(d), provider: d.adapter && d.adapter.name ? d.adapter.name : 'none', capabilities: d.adapter && d.adapter.capabilities ? d.adapter.capabilities() : {}, limits: LIMITS, usage: s.usage, settings: s.settings, contacts: s.contacts, calls, messages: s.messages.slice().sort((a, b) => b.at - a.at).map((m) => (m.category ? m : { ...m, category: 'message', action: m.action || '' })), health: healthView(d, s) });
}
function setConfig(d, body) {
  const g = ownerOk(d); if (g) return g;
  const s = load(d);
  if (body && body.settings) {
    const st = body.settings;
    if ('messageNotify' in st) { if (!['urgent', 'all'].includes(st.messageNotify)) return out(400, { error: 'messageNotify' }); s.settings.messageNotify = st.messageNotify; }
    if ('browserAgentId' in st) { const v = String(st.browserAgentId || ''); if (v && !/^agent_[A-Za-z0-9]{8,64}$/.test(v)) return out(400, { error: 'agent_id' }); s.settings.browserAgentId = v; }
    if ('phoneAgentId' in st) { const v = String(st.phoneAgentId || ''); if (v && !/^agent_[A-Za-z0-9]{8,64}$/.test(v)) return out(400, { error: 'agent_id' }); s.settings.phoneAgentId = v; }
    for (const k of ['ownerNumber', 'mayaNumber']) if (k in st) { const n = st[k] ? e164(st[k]) : ''; if (st[k] && !n) return out(400, { error: 'number', field: k }); s.settings[k] = n; }
    if (Array.isArray(st.forwardingNumbers)) { const ns = st.forwardingNumbers.map(e164); if (ns.some((n) => !n)) return out(400, { error: 'number', field: 'forwardingNumbers' }); s.settings.forwardingNumbers = ns.slice(0, 5); }
    if (s.settings.ownerNumber && s.settings.ownerNumber === s.settings.mayaNumber) return out(400, { error: 'loop_owner_is_maya' });
  }
  if (Array.isArray(body && body.contacts)) {
    const list = [];
    for (const c of body.contacts.slice(0, 500)) {
      const n = e164(c && c.number); if (!n || !['vip', 'allowed', 'blocked'].includes(c.kind)) return out(400, { error: 'contact', number: c && c.number });
      if (!list.some((x) => x.number === n)) list.push({ number: n, name: String(c.name || '').slice(0, 80), kind: c.kind });
    }
    s.contacts = list;
  }
  save(d, s); return out(200, { ok: true });
}
function remove(d, body) {
  const g = ownerOk(d); if (g) return g;
  const s = load(d), id = String(body && body.id || '');
  if (body && body.kind === 'call' && s.calls[id]) { if (!['ended', 'rejected', 'message_taken'].includes(s.calls[id].state)) return out(409, { error: 'active' }); delete s.calls[id]; }
  else if (body && body.kind === 'message') s.messages = s.messages.filter((m) => m.id !== id);
  else if (body && body.kind === 'all_history') { for (const [k, c] of Object.entries(s.calls)) if (['ended', 'rejected', 'message_taken'].includes(c.state)) delete s.calls[k]; s.messages = []; }
  else return out(404, { error: 'not_found' });
  save(d, s); return out(200, { ok: true });
}

// Service on/off from the admin screen. OFF always works; ON needs Maya's number, and the owner's number only when the
// provider can transfer calls (it is the transfer target). SIP (no transfer) runs with Maya's number alone.
// The switch is a file on the server (d.setSwitch).
function setSwitch(d, body) {
  const g = ownerOk(d); if (g) return g;
  const on = body && body.on === true;
  if (on) {
    const s = load(d), caps = (d.adapter && d.adapter.capabilities && d.adapter.capabilities()) || {};
    if (!e164(s.settings.mayaNumber) || (caps.serverTransfer && !e164(s.settings.ownerNumber))) return out(409, { error: 'not_configured' });
  }
  try { d.setSwitch(on); } catch { return out(500, { error: 'switch' }); }
  log(d, { ev: 'tel_switch', on }); return out(200, { ok: true, enabled: on });
}

// ---------- v3.8 voice diagnostics (browser call with Maya) ----------
// Short diagnostic reports sent by the browser at the end of a call, for the admin screen. Own switch (file data/tel-voicediag-on,
// absent = OFF). No audio, no transcript, no tokens, no user data: the server RE-VALIDATES everything against fixed lists
// (the browser is not trusted). Limited by time (3 days), count (30 calls), size (8 KB a report, 60 KB in total).
// Nothing here changes how a call works, calls no AI and costs nothing.
const VDIAG = { maxSessions: 30, maxAgeMs: 3 * 86400000, maxEvents: 60, maxReportBytes: 8192, maxTotalBytes: 61440 };
const VD_EV = new Set(['start', 'session_granted', 'webrtc_try', 'webrtc_failed', 'websocket_try', 'start_failed', 'connected', 'status', 'disconnect', 'sdk_error', 'audio_received', 'no_audio_while_speaking', 'no_audio_after_10s', 'mic_heard', 'mic_quiet_15s', 'autoplay_blocked', 'page_hidden', 'page_visible', 'outputs', 'end', 'conversation', 'perm', 'net', 'chunks_arriving', 'audio_data_no_sound', 'no_chunks_while_speaking', 'no_reply_8s', 'msg_user', 'msg_agent', 'mic_muted', 'mic_unmuted']);
const VD_ENUM = {
  transport: ['webrtc', 'websocket', 'none'], verdict: ['ok', 'browser_playback', 'agent_not_sending', 'no_reply', 'no_audio', 'unknown'],
  audio: ['off', 'waiting', 'received', 'silent'], mic: ['off', 'waiting', 'heard', 'quiet'], chunkMetric: ['none', 'counted', 'unavailable'],
  env: ['android-chrome', 'android-other', 'ios', 'desktop-chrome', 'desktop-other'],
};
const VD_DETAIL = /^[A-Za-z0-9_:.,= -]{1,40}$/;
const vdiagOff = (d) => { try { return typeof d.voiceDiagOn !== 'function' || !d.voiceDiagOn(); } catch { return true; } };
function vdClean(b, now) {
  if (!b || typeof b !== 'object') return null;
  const r = { at: now };
  for (const k of Object.keys(VD_ENUM)) { if (!VD_ENUM[k].includes(b[k])) return null; r[k] = b[k]; }
  r.callId = typeof b.callId === 'string' && /^conv_[A-Za-z0-9]{8,60}$/.test(b.callId) ? b.callId : '';
  r.outputs = Number.isInteger(b.outputs) && b.outputs >= 0 && b.outputs <= 50 ? b.outputs : null;
  r.visible = b.visible === true;
  r.seconds = Number.isFinite(b.seconds) ? Math.max(0, Math.min(7200, Math.round(b.seconds))) : 0;
  if (!Array.isArray(b.events)) return null;
  r.events = [];
  for (const e of b.events.slice(0, VDIAG.maxEvents)) {
    if (!e || !VD_EV.has(e.ev) || !Number.isFinite(e.t)) continue;
    const x = { t: Math.max(0, Math.min(7200, Math.round(e.t * 10) / 10)), ev: e.ev };
    if (typeof e.d === 'string' && VD_DETAIL.test(e.d)) x.d = e.d;
    r.events.push(x);
  }
  if (JSON.stringify(r).length > VDIAG.maxReportBytes) return null;
  return r;
}
function vdTrim(list, now) {
  let l = list.filter((x) => now - x.at < VDIAG.maxAgeMs).sort((a, b) => b.at - a.at).slice(0, VDIAG.maxSessions);
  while (l.length > 1 && JSON.stringify(l).length > VDIAG.maxTotalBytes) l = l.slice(0, -1);
  return l;
}
function voiceDiagPost(d, body) {
  const g = ownerOk(d); if (g) return g;
  if (vdiagOff(d)) return out(503, { error: 'voice_diag_off' });
  const r = vdClean(body && body.report, d.now); if (!r) return out(400, { error: 'report' });
  const s = load(d);
  const list = (Array.isArray(s.vdiag) ? s.vdiag : []).filter((x) => !(r.callId && x.callId === r.callId));
  list.push(r); s.vdiag = vdTrim(list, d.now); save(d, s);
  return out(200, { ok: true, kept: s.vdiag.length });
}
function voiceDiagList(d) {
  const g = ownerOk(d, true); if (g) return g;
  const s = load(d), list = vdTrim(Array.isArray(s.vdiag) ? s.vdiag : [], d.now);
  return out(200, { enabled: !vdiagOff(d), retentionDays: VDIAG.maxAgeMs / 86400000, maxSessions: VDIAG.maxSessions, sessions: list });
}
function voiceDiagClear(d) {
  const g = ownerOk(d); if (g) return g;
  const s = load(d); s.vdiag = []; save(d, s); return out(200, { ok: true });
}
// ON/OFF from the admin screen. OFF also wipes what was stored (nothing lingers once diagnostics are switched off).
function voiceDiagSwitch(d, body) {
  const g = ownerOk(d); if (g) return g;
  const on = body && body.on === true;
  try { d.setVoiceDiag(on); } catch { return out(500, { error: 'switch' }); }
  if (!on) { const s = load(d); s.vdiag = []; save(d, s); }
  log(d, { ev: 'tel_voicediag_switch', on }); return out(200, { ok: true, enabled: on });
}

// ---------- provider adapters ----------
// Capability flags are the contract: serverTransfer=false means NO transfer at all (message only).
function mockAdapter(opts = {}) {
  const calls = [];
  return {
    name: 'mock', calls,
    capabilities: () => ({ serverTransfer: opts.serverTransfer !== false, serverHangup: opts.serverHangup !== false, outbound: true }),
    transfer: async (a) => { calls.push(['transfer', a]); if (opts.transferThrows) throw new Error('provider down'); return opts.failTransfer ? { ok: false } : { ok: true }; },
    dial: async (a) => { calls.push(['dial', a]); if (opts.dialThrows) throw new Error('provider down'); return opts.failDial ? { ok: false } : { ok: true, callId: 'MOCK-OUT-' + calls.length }; },
    hangup: async (a) => { calls.push(['hangup', a]); if (opts.hangupThrows) throw new Error('provider down'); return opts.failHangup ? { ok: false } : { ok: true }; },
  };
}
// Twilio: transfer = redirect the live call to <Dial> the owner (server-side, not by the model). Outbound goes through ElevenLabs.
// ElevenLabs documents transfers only through the agent's own transfer_to_number tool; redirecting a call that the native
// ElevenLabs integration holds is NOT documented. So server-side transfer stays OFF until a real test proves it and the owner sets
// transferVerified=true. Until then approved calls get a message instead (never an unverified transfer).
function twilioAdapter({ accountSid, authToken, fetch: f, placeOutbound, callerId, transferVerified = false }) {
  const auth = 'Basic ' + Buffer.from(accountSid + ':' + authToken).toString('base64');
  const call = (sid, form) => f('https://api.twilio.com/2010-04-01/Accounts/' + encodeURIComponent(accountSid) + '/Calls/' + encodeURIComponent(sid) + '.json', { method: 'POST', headers: { Authorization: auth, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form).toString() });
  const esc = (x) => String(x).replace(/[<>&"']/g, '');
  return {
    name: 'twilio',
    capabilities: () => ({ serverTransfer: transferVerified === true, serverHangup: true, outbound: typeof placeOutbound === 'function' }),
    transfer: async ({ providerCallId, to }) => { const r = await call(providerCallId, { Twiml: '<Response><Dial callerId="' + esc(callerId || '') + '" timeout="25">' + esc(to) + '</Dial></Response>' }); return { ok: !!(r && r.ok) }; },
    hangup: async ({ callId }) => { const r = await call(callId, { Status: 'completed' }); return { ok: !!(r && r.ok) }; },
    dial: async ({ to }) => (placeOutbound ? placeOutbound(to) : { ok: false }),
  };
}
// Generic SIP trunk (e.g. an Israeli provider): no server-controlled transfer unless that provider exposes an API for it.
function sipAdapter({ placeOutbound } = {}) {
  return { name: 'sip', capabilities: () => ({ serverTransfer: false, serverHangup: false, outbound: typeof placeOutbound === 'function' }), transfer: async () => ({ ok: false }), dial: async ({ to }) => (placeOutbound ? placeOutbound(to) : { ok: false }), hangup: async () => ({ ok: false }) };
}

// v3.4 - call history, transcripts and recordings for the owner (read-only), audio proxy WITHOUT storage, prepared (inert) deletion.
// Everything comes from ElevenLabs on demand through d.elFetch (key stays in server.js). Only conversations of the two configured
// agents (browserAgentId, phoneAgentId) are ever returned; any other conversation answers 404. Own switch d.historyKilled
// (file data/tel-history-on, absent = OFF). Deletion needs a SECOND switch (data/tel-history-delete-on) plus confirm:true.

// ---- Hebrew display of summaries/titles (v3.6). ElevenLabs writes summaries and titles in English; the owner wants Hebrew only. The
// transcript is never touched. Only text that is already masked is sent out, one batch per request, the result is cached by the hash
// of the source text (30-day retention like everything else), a daily cap bounds the cost, and any failure just shows the original.
const HE = Object.freeze({ perDay: 80, maxItems: 40, maxChars: 1500, capUsd: 0.10, estPerItemUsd: 0.001, timeoutMs: 12000, coolOffMs: 300000 });
const HE_LET = /\p{L}/gu, HE_HEB = /[֐-׿]/g;
function hebRatio(t) { const l = (String(t).match(HE_LET) || []).length; if (!l) return 1; return (String(t).match(HE_HEB) || []).length / l; }
const needsHe = (t) => typeof t === 'string' && t.trim().length > 0 && hebRatio(t) < 0.5;
const heKey = (t) => crypto.createHash('sha256').update(t).digest('hex').slice(0, 32);
let heCoolUntil = 0; // after a failure the history screen does not wait on the translator again for a few minutes
// Data minimisation: the translator only ever sees the (already masked) title/summary text. Emails, links and long digit runs (phones, ids) are swapped for
// placeholders before sending and put back afterwards; if the model drops or duplicates a placeholder the whole result is rejected.
const SHIELD = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+|https?:\/\/\S+|\+?\d[\d\s().-]{5,}\d/g;
function shield(t) { const map = []; const s = t.replace(SHIELD, (m) => { map.push(m); return '[#' + map.length + ']'; }); return { s, map }; }
function unshield(o, map) { for (let i = 1; i <= map.length; i++) if (o.split('[#' + i + ']').length !== 2) return null; if (/\[#\d+\]/.test(o.replace(new RegExp('\\[#[1-' + Math.max(map.length, 1) + ']\\]', 'g'), ''))) return null; return o.replace(/\[#(\d+)\]/g, (_, n) => map[Number(n) - 1]); }
async function toHebrew(d, texts) {
  const res = new Map(); const want = [...new Set(texts.filter(needsHe))].slice(0, HE.maxItems);
  if (!want.length) return res;
  let s = load(d); const todo = [];
  for (const t of want) { const c = s.he[heKey(t)]; if (c && typeof c.t === 'string') res.set(t, c.t); else todo.push(t); }
  if (!todo.length || typeof d.translate !== 'function' || d.now < heCoolUntil) return res;
  const spent = s.usage.translateCostToday || 0;
  if ((s.usage.translateToday || 0) + todo.length > HE.perDay || spent + todo.length * HE.estPerItemUsd > HE.capUsd) { log(d, { ev: 'tel_translate_cap' }); return res; }
  s.usage.translateToday = (s.usage.translateToday || 0) + todo.length; s.usage.translateCostToday = Math.round((spent + todo.length * HE.estPerItemUsd) * 1e6) / 1e6; save(d, s); // counted BEFORE the call (at the worst-case estimate): a crash cannot grant a free retry
  const sh = todo.map((t) => shield(t.slice(0, HE.maxChars)));
  let r = null, timer; try { r = await Promise.race([d.translate(sh.map((x) => x.s)), new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('timeout')), HE.timeoutMs); })]); } catch { heCoolUntil = d.now + HE.coolOffMs; log(d, { ev: 'tel_translate_error' }); return res; } finally { clearTimeout(timer); }
  const outp = Array.isArray(r) ? r : r && Array.isArray(r.texts) ? r.texts : null, cost = r && !Array.isArray(r) && Number.isFinite(r.costUsd) && r.costUsd >= 0 ? r.costUsd : null;
  s = load(d); // state may have changed during the await
  if (cost !== null) { s.usage.translateCostToday = Math.round(Math.max(0, (s.usage.translateCostToday || 0) - todo.length * HE.estPerItemUsd + cost) * 1e6) / 1e6; } // replace the estimate with the real cost
  if (!outp || outp.length !== todo.length) { heCoolUntil = d.now + HE.coolOffMs; log(d, { ev: 'tel_translate_bad', why: /^(http_\d{3}|length|parse|empty|shape)$/.test(String(r && r.why)) ? r.why : outp ? 'count' : 'null', n: todo.length }); save(d, s); return res; } // reason code only: never any text
  todo.forEach((t, i) => {
    const o = outp[i]; if (typeof o !== 'string' || !o.trim() || o.length > HE.maxChars * 3 || hebRatio(o) < 0.5) return; // not Hebrew: do not show, do not cache
    const back = unshield(o.trim(), sh[i].map); if (back === null) return; // a placeholder was lost or invented
    const m = maskText(back); s.he[heKey(t)] = { t: m, at: d.now }; res.set(t, m);
  });
  save(d, s); return res;
}
const HIST = Object.freeze({ pageSize: 30, audioMaxBytes: 30 * 1024 * 1024, listPerHour: 600, detailPerHour: 300, audioPerHour: 60, deletePerHour: 30 });
const histOff = (d) => { try { return typeof d.historyKilled !== 'function' || typeof d.elFetch !== 'function' || !!d.historyKilled(); } catch { return true; } };
const histWin = { list: [], detail: [], audio: [], del: [] };
const _resetHistoryMemory = () => { heCoolUntil = 0; for (const k of Object.keys(histWin)) histWin[k].length = 0; }; // tests only
function histRate(d, kind, max) { const w = histWin[kind]; while (w.length && d.now - w[0] > 3600000) w.shift(); if (w.length >= max) return false; w.push(d.now); return true; }
const CURSOR = /^[A-Za-z0-9+/=_-]{1,600}$/;
const HIST_AGENTS = (s) => [['browser', s.settings.browserAgentId], ['phone', s.settings.phoneAgentId]].filter(([, id]) => id);
const kindOfAgent = (s, agentId) => { const f = HIST_AGENTS(s).find(([, id]) => id === agentId); return f ? f[0] : ''; };
const srcLabel = (src) => BROWSER_SOURCES.includes(src) ? 'web' : ['sip_trunk', 'twilio'].includes(src) ? 'phone' : 'other';
const num = (x) => (Number.isFinite(Number(x)) ? Number(x) : 0);
async function elJson(d, p) { // null = the conversation does not exist (404); throws on anything else
  const r = await d.elFetch(p, { method: 'GET' });
  if (r.status === 404) return null;
  if (r.status !== 200 || !r.json || typeof r.json !== 'object') throw new Error('elevenlabs status ' + r.status);
  return r.json;
}
function histGate(d) { const g = ownerOk(d, true); if (g) return g; if (histOff(d)) return out(503, { error: 'disabled' }); return null; }
function historyList(d, q = {}) {
  return (async () => {
    const g = histGate(d); if (g) return g;
    if (!histRate(d, 'list', HIST.listPerHour)) return out(429, { error: 'rate' });
    const s = load(d), kind = String(q.agent || 'browser');
    if (!['browser', 'phone'].includes(kind)) return out(400, { error: 'agent' });
    const agentId = (HIST_AGENTS(s).find(([k]) => k === kind) || [])[1];
    if (!agentId) return out(503, { error: 'not_configured' });
    const cursor = q.cursor ? String(q.cursor) : ''; if (cursor && !CURSOR.test(cursor)) return out(400, { error: 'cursor' });
    let j; try { j = await elJson(d, '/v1/convai/conversations?agent_id=' + encodeURIComponent(agentId) + '&page_size=' + HIST.pageSize + (cursor ? '&cursor=' + encodeURIComponent(cursor) : '')); } catch { log(d, { ev: 'tel_history_error', op: 'list' }); return out(502, { error: 'history_unavailable' }); }
    const list = Array.isArray(j && j.conversations) ? j.conversations : [];
    const msgsBy = new Set(s.messages.map((m) => m.convId).filter(Boolean));
    for (const c of Object.values(s.calls)) if (c.conversationId && s.messages.some((m) => m.callId === c.id)) msgsBy.add(c.conversationId);
    const rows = list.filter((c) => c && CONV_ID.test(String(c.conversation_id || '')) && c.agent_id === agentId).map((c) => ({
      id: c.conversation_id, agent: kind, source: srcLabel(String(c.conversation_initiation_source || '')), startedAt: num(c.start_time_unix_secs) * 1000,
      durationSec: num(c.call_duration_secs), status: String(c.status || 'unknown'), result: String(c.call_successful || ''), title: maskText(String(c.call_summary_title || '').slice(0, 120)),
      userMessages: num(c.user_message_count), language: String(c.main_language || ''), costUsd: Math.round(num(c.cost_fiat) * 10000) / 10000, hasMessage: msgsBy.has(c.conversation_id) }));
    const heMap = await toHebrew(d, rows.map((r) => r.title)); for (const r of rows) { const h = heMap.get(r.title); if (h) { r.title = h; r.titleTranslated = true; } }
    return out(200, { agent: kind, rows, nextCursor: j && j.has_more && typeof j.next_cursor === 'string' && CURSOR.test(j.next_cursor) ? j.next_cursor : '', hasMore: !!(j && j.has_more) });
  })();
}
// Detail of ONE conversation of a configured agent; null result = not found (also for any other agent: no information leak).
async function histDetail(d, s, id) {
  const j = await elJson(d, '/v1/convai/conversations/' + id); if (!j) return null;
  const kind = kindOfAgent(s, String(j.agent_id || '')); if (!kind) return null;
  return { j, kind };
}
function historyGet(d, q = {}) {
  return (async () => {
    const g = histGate(d); if (g) return g;
    const id = String(q.id || ''); if (!CONV_ID.test(id)) return out(400, { error: 'conversation_id' });
    if (!histRate(d, 'detail', HIST.detailPerHour)) return out(429, { error: 'rate' });
    const s = load(d); let r; try { r = await histDetail(d, s, id); } catch { log(d, { ev: 'tel_history_error', op: 'detail' }); return out(502, { error: 'history_unavailable' }); }
    if (!r) return out(404, { error: 'not_found' });
    const { j, kind } = r, md = j.metadata || {};
    const turns = (Array.isArray(j.transcript) ? j.transcript : []).filter((t) => t && (t.role === 'user' || t.role === 'agent') && typeof t.message === 'string' && t.message.trim())
      .map((t) => ({ role: t.role, text: t.message.slice(0, 4000), t: num(t.time_in_call_secs) }));
    const audioDeleted = !!num(j.deleted_audio_at_time_unix_secs), transcriptDeleted = !!num(j.deleted_transcript_at_time_unix_secs);
    const hasAudio = j.has_audio === true && !audioDeleted;
    const summary = j.analysis && typeof j.analysis.transcript_summary === 'string' ? maskText(j.analysis.transcript_summary.slice(0, 1500)) : '';
    const heS = summary ? (await toHebrew(d, [summary])).get(summary) : ''; const summaryHe = heS || summary;
    return out(200, { id, summaryTranslated: !!heS, agent: kind, source: srcLabel(String(md.conversation_initiation_source || '')), startedAt: num(md.start_time_unix_secs) * 1000, durationSec: num(md.call_duration_secs),
      status: String(j.status || 'unknown'), result: String(j.analysis && j.analysis.call_successful || ''), terminationReason: maskText(String(md.termination_reason || '').slice(0, 200)),
      hasAudio, audioDeleted, transcriptDeleted, hasTranscript: turns.length > 0, summary: summaryHe, transcript: maskTurns(turns) });
  })();
}
const AUDIO_TYPES = ['audio/mpeg', 'audio/wav', 'audio/x-wav', 'audio/ogg', 'audio/mp4', 'audio/webm'];
function historyAudio(d, q = {}) {
  return (async () => {
    const g = histGate(d); if (g) return g;
    const id = String(q.id || ''); if (!CONV_ID.test(id)) return out(400, { error: 'conversation_id' });
    if (!histRate(d, 'audio', HIST.audioPerHour)) return out(429, { error: 'rate' });
    const s = load(d); let r; try { r = await histDetail(d, s, id); } catch { log(d, { ev: 'tel_history_error', op: 'audio_detail' }); return out(502, { error: 'history_unavailable' }); }
    if (!r) return out(404, { error: 'not_found' });
    if (r.j.has_audio !== true || num(r.j.deleted_audio_at_time_unix_secs)) return out(404, { error: 'no_audio' });
    let a; try { a = await d.elFetch('/v1/convai/conversations/' + id + '/audio', { method: 'GET', binary: true, maxBytes: HIST.audioMaxBytes }); } catch { log(d, { ev: 'tel_history_error', op: 'audio' }); return out(502, { error: 'history_unavailable' }); }
    if (a.status === 404 || a.status === 422) return out(404, { error: 'no_audio' });
    if (a.status === 413) return out(413, { error: 'too_large' });
    if (a.status !== 200 || !Buffer.isBuffer(a.buffer) || !a.buffer.length) return out(502, { error: 'history_unavailable' });
    if (a.buffer.length > HIST.audioMaxBytes) return out(413, { error: 'too_large' });
    const type = AUDIO_TYPES.includes(String(a.type || '').split(';')[0].trim().toLowerCase()) ? String(a.type).split(';')[0].trim().toLowerCase() : 'audio/mpeg';
    log(d, { ev: 'tel_history_audio' });
    return { status: 200, body: null, audio: { buffer: a.buffer, type } }; // streamed by the route, never written to disk
  })();
}
// Deletion is PREPARED only: without data/tel-history-delete-on AND confirm:true the call returns the plan and changes nothing.
function historyDelete(d, body) {
  return (async () => {
    const g = ownerOk(d); if (g) return g; if (histOff(d)) return out(503, { error: 'disabled' });
    const id = String(body && body.id || ''); if (!CONV_ID.test(id)) return out(400, { error: 'conversation_id' });
    if (!histRate(d, 'del', HIST.deletePerHour)) return out(429, { error: 'rate' });
    const s = load(d); let r; try { r = await histDetail(d, s, id); } catch { return out(502, { error: 'history_unavailable' }); }
    if (!r) return out(404, { error: 'not_found' });
    const callIds = Object.values(s.calls).filter((c) => c.conversationId === id).map((c) => c.id);
    const msgs = s.messages.filter((m) => m.convId === id || callIds.includes(m.callId));
    const plan = { elevenlabs: { conversation: id, audio: r.j.has_audio === true, transcript: true }, local: { calls: callIds.length, messages: msgs.length } };
    let armed = false; try { armed = typeof d.historyDeleteOn === 'function' && !!d.historyDeleteOn(); } catch { armed = false; }
    if (!(armed && body.confirm === true)) return out(200, { dryRun: true, deleteEnabled: armed, plan });
    let x; try { x = await d.elFetch('/v1/convai/conversations/' + id, { method: 'DELETE' }); } catch { return out(502, { error: 'delete_failed' }); }
    if (![200, 204, 404].includes(x.status)) return out(502, { error: 'delete_failed' }); // ElevenLabs first: local records stay if it failed
    const s2 = load(d); s2.messages = s2.messages.filter((m) => !(m.convId === id || callIds.includes(m.callId))); for (const cid of callIds) delete s2.calls[cid];
    save(d, s2); log(d, { ev: 'tel_history_deleted' });
    return out(200, { deleted: true, plan });
  })();
}

module.exports = { triageAiRefine, TRIAGE_AI, analyzeText, decideUrgency, applyTriage, messageEdit, triageNotify, TRIAGE, TRIAGE_CATS, TRIAGE_ACTIONS, _resetTriageMemory, HE, hebRatio, toHebrew, maskText, maskTurns, scrubState, HEALTH, _resetHealthMemory, LIMITS, e164, twilioSignature, init, screen, checkDecision, takeMessage, takeBrowserMessage, pendingAction, sweepPending, classifyConv, parseConversation, historyList, historyGet, historyAudio, historyDelete, HIST, _resetHistoryMemory, decide, dialRequest, dialConfirm, dialResolve, parseDialCommand, setOutSwitch, elevenSipOutbound, outCfg, postCall, twilioStatus, sweep, overview, setConfig, remove, setSwitch, voiceDiagPost, voiceDiagList, voiceDiagClear, voiceDiagSwitch, VDIAG, mockAdapter, twilioAdapter, sipAdapter };
