'use strict';
// Sensitive-data masking: targeted detection, phone numbers and ordinary numbers preserved, nothing sensitive in
// stored state, messages, pushes, logs or the owner overview. No network, no cost.
const test = require('node:test'), assert = require('node:assert'), crypto = require('crypto');
const T = require('../telephony.js');
const GW = 'g'.repeat(40), TOOL = 't'.repeat(40), WH = 'whsec_' + 'w'.repeat(30);
const OWNER = '+972501111111', MAYA = '+97233000001', CALLER = '+972504444444';
const AGENT = 'agent_8001m92cek3sea5shenwnwmmemcn';
const T0 = Date.UTC(2026, 11, 7, 9, 0, 0);
const SECRETS = ['4111111111111111', '5555555555554444', '378282246310005', '123456782', 'Abc123!', '482913', '9876', '620108000000099999999'];
function env(state) {
  const st = { v: state || null, pushes: [], logs: [] };
  const d = {
    now: T0, headers: { 'x-tel-tool-token': TOOL }, readGatewayToken: () => GW, readToolToken: () => TOOL, readWebhookSecret: () => WH, readTwilioAuth: () => '',
    killed: () => false, readState: () => (st.v ? JSON.parse(JSON.stringify(st.v)) : null), writeState: (s) => { st.v = JSON.parse(JSON.stringify(s)); },
    push: async (p) => { st.pushes.push(p); }, log: (e) => st.logs.push(e), adapter: T.sipAdapter(),
  };
  const owner = { ...d, headers: { 'x-mcp-token': GW, origin: 'https://michael1986.com', host: 'michael1986.com' } };
  assert.strictEqual(T.setConfig(owner, { settings: { ownerNumber: OWNER, mayaNumber: MAYA, phoneAgentId: AGENT, messageNotify: 'all' } }).status, 200);
  return { d, st, owner };
}
const sign = (raw, t) => 't=' + t + ',v0=' + crypto.createHmac('sha256', WH).update(t + '.' + raw).digest('hex');
const digitsOf = (s) => String(s).replace(/\D/g, '');
function noSecretIn(label, blob) {
  const s = typeof blob === 'string' ? blob : JSON.stringify(blob), dg = digitsOf(s);
  for (const x of SECRETS) {
    if (/^\d+$/.test(x)) assert.ok(!dg.includes(x), label + ' leaks ' + x.slice(0, 4) + '…');
    else assert.ok(!s.includes(x), label + ' leaks a password');
  }
}

test('mask: payment cards are masked anywhere (Luhn + issuer), with spaces or dashes, even with no keyword', () => {
  for (const c of ['4111 1111 1111 1111', '5555-5555-5555-4444', '378282246310005', '4111111111111111'])
    assert.match(T.maskText('המספר הוא ' + c + ' תודה'), /^המספר הוא \[כרטיס הוסתר\] תודה$/, c);
});

test('mask: keyword-scoped details - Isracard, CVV, expiry, ID, bank, IBAN, password, one-time code, PIN', () => {
  const cases = [
    ['הישראכרט שלי 12345678', 'כרטיס'], ['קוד האבטחה 123', 'קוד'], ['3 הספרות בגב: 987', 'קוד'], ['תוקף 08/27', 'תוקף'],
    ['תעודת זהות 123456782', 'ת"ז'], ['ת"ז 12345678', 'ת"ז'], ['מספר חשבון 123456 סניף 789', 'חשבון'],
    ['IBAN IL620108000000099999999', 'חשבון'], ['הסיסמה שלי היא Abc123!', 'קוד'], ['קוד אימות 482913', 'קוד'], ['ה-PIN הוא 9876', 'קוד'],
  ];
  for (const [txt, kind] of cases) {
    const m = T.maskText(txt); assert.ok(m.includes('[' + kind + ' הוסתר]'), txt + ' -> ' + m); noSecretIn(txt, m);
  }
  assert.ok(!/123456/.test(T.maskText('מספר חשבון 123456 סניף 789')) && !/789/.test(T.maskText('מספר חשבון 123456 סניף 789')));
});

test('mask: numbers spoken as Hebrew words', () => {
  const card16 = 'ארבע אחת אחת אחת אחת אחת אחת אחת אחת אחת אחת אחת אחת אחת אחת אחת';
  assert.strictEqual(T.maskText('המספר ' + card16), 'המספר [כרטיס הוסתר]');
  assert.ok(T.maskText('תעודת זהות אחת שתיים שלוש ארבע חמש שש שבע שמונה ושתיים').includes('הוסתר'));
  const phoneWords = 'אפס חמש אפס אחת שתיים שלוש ארבע חמש שש שבע';
  assert.strictEqual(T.maskText('תחזור אליי ל' + phoneWords), 'תחזור אליי ל' + phoneWords, 'a phone number in words stays');
});

test('mask: phone numbers and ordinary numbers are never masked', () => {
  const keep = ['0501234567', '050-123-4567', '+972501234567', '972501234567', '03-5551234', '077-1234567', '+44 7911 123456',
    'זה עולה 350 שקל', 'נפגשים ב-5.12.2026 בשעה 15:30', 'מספר הזמנה 48213', 'שנת 2026', 'מעקב 1234567812345678', 'דירה 4 קומה 12'];
  for (const k of keep) assert.strictEqual(T.maskText(k), k, k);
  // a phone next to a card keyword (caller refuses the card and leaves a number) stays readable
  const t = 'לא אתן כרטיס אשראי, תחזרו ל-054-7654321';
  assert.strictEqual(T.maskText(t), t);
});

test('mask: card dictated in chunks over several turns is masked; context expires after 3 turns', () => {
  const turns = [
    { role: 'agent', text: 'במה אפשר לעזור?' }, { role: 'user', text: 'אני רוצה לשלם בכרטיס אשראי' },
    { role: 'agent', text: 'אני לא מקבלת פרטי אשראי בטלפון.' }, { role: 'user', text: '4580 1234' }, { role: 'user', text: '5678 9012' },
    { role: 'agent', text: 'בסדר.' }, { role: 'user', text: 'תחזרו אליי ל-0501234567' },
    { role: 'agent', text: 'מה עוד?' }, { role: 'agent', text: 'רגע' }, { role: 'user', text: 'הזמנה 48213' },
  ];
  const m = T.maskTurns(turns);
  assert.ok(m[3].text.includes('הוסתר') && m[4].text.includes('הוסתר'), JSON.stringify(m.slice(3, 5)));
  assert.strictEqual(m[6].text, 'תחזרו אליי ל-0501234567');
  assert.strictEqual(m[9].text, 'הזמנה 48213', 'context expired');
  assert.strictEqual(m[0].text, turns[0].text);
});

test('mask: idempotent and never throws on odd input', () => {
  for (const x of ['', null, undefined, 12345, '4111 1111 1111 1111 ו-קוד האבטחה 123', 'x'.repeat(5000)]) {
    const a = T.maskText(x); assert.strictEqual(T.maskText(a), a);
  }
});

test('end to end: sensitive data never reaches state, messages, pushes, logs or the overview', async () => {
  const e = env();
  T.init(e.d, { caller_id: CALLER, called_number: MAYA, agent_id: AGENT, call_sid: 'sip-1', conversation_id: 'conv_1' });
  // tool message with a card in the text and the subject; callback stays a phone number
  assert.strictEqual(T.takeMessage(e.d, { call_id: 'sip-1', name: 'דני', subject: 'תשלום 4111 1111 1111 1111', callback: '050-444-4444', urgency: 'high', text: 'הכרטיס 4111111111111111 קוד האבטחה 123 ת"ז 123456782 הסיסמה Abc123!' }).status, 200);
  const raw = JSON.stringify({ type: 'post_call_transcription', data: { agent_id: AGENT, conversation_id: 'conv_1',
    transcript: [{ role: 'agent', message: 'שלום' }, { role: 'user', message: 'הכרטיס שלי 5555-5555-5555-4444 תוקף 08/27' }, { role: 'agent', message: 'אני לא מקבלת פרטי אשראי' }, { role: 'user', message: 'קוד אימות 482913, ה-PIN הוא 9876' }, { role: 'user', message: 'IBAN IL620108000000099999999' }],
    analysis: { transcript_summary: 'המתקשר מסר כרטיס 378282246310005 ות"ז 123456782', data_collection_results: { details: { value: 'כרטיס 5555555555554444' } } },
    metadata: { call_duration_secs: 70, cost_fiat: 0.1, phone_call: { type: 'sip_trunking', external_number: CALLER, call_sid: 'sip-1' } } } });
  assert.strictEqual(T.postCall(e.d, raw, { 'elevenlabs-signature': sign(raw, Math.floor(T0 / 1000)) }).status, 200);
  await new Promise((r) => setImmediate(r));
  const msg = e.st.v.messages[0];
  assert.strictEqual(msg.callback, CALLER); assert.ok(msg.text.includes('[כרטיס הוסתר]'));
  noSecretIn('state', e.st.v); noSecretIn('pushes', e.st.pushes); noSecretIn('logs', e.st.logs);
  assert.ok(e.st.pushes.length >= 1, 'urgent message pushed');
  noSecretIn('overview', T.overview(e.owner).body);
  assert.ok(JSON.stringify(e.st.v).includes(CALLER), 'caller number kept');
});

test('end to end: post-call backup message (no tool call, urgent push) is masked too', async () => {
  const e = env();
  T.init(e.d, { caller_id: CALLER, called_number: MAYA, agent_id: AGENT, call_sid: 'sip-2', conversation_id: 'conv_2' });
  const raw = JSON.stringify({ type: 'post_call_transcription', data: { agent_id: AGENT, conversation_id: 'conv_2',
    transcript: [{ role: 'user', message: 'תעבירי למיכאל, הכרטיס 4111 1111 1111 1111' }],
    analysis: { transcript_summary: 'ביקש לשלם, ת"ז 123456782', data_collection_results: { subject: { value: 'תשלום בכרטיס 4111111111111111' }, callback_number: { value: '0504444444' }, urgency: { value: 'high' }, details: { value: 'קוד האבטחה 123' } } },
    metadata: { call_duration_secs: 40, phone_call: { type: 'sip_trunking', external_number: CALLER, call_sid: 'sip-2' } } } });
  assert.strictEqual(T.postCall(e.d, raw, { 'elevenlabs-signature': sign(raw, Math.floor(T0 / 1000)) }).status, 200);
  await new Promise((r) => setImmediate(r));
  assert.strictEqual(e.st.v.messages[0].source, 'post_call'); assert.strictEqual(e.st.v.messages[0].callback, CALLER);
  noSecretIn('state', e.st.v); noSecretIn('pushes', e.st.pushes);
});

test('migration: data stored by the previous version is masked on first load and in the overview', () => {
  const old = env(); T.init(old.d, { caller_id: CALLER, called_number: MAYA, agent_id: AGENT, call_sid: 'sip-3', conversation_id: 'conv_3' });
  const s = old.st.v; delete s.maskV;
  s.calls['sip-3'].summary = 'כרטיס 4111 1111 1111 1111'; s.calls['sip-3'].transcript = [{ role: 'user', text: 'ת"ז 123456782' }];
  s.messages.push({ id: 'm1', callId: 'sip-3', at: T0, name: 'x', subject: 'קוד אימות 482913', text: '5555555555554444', callback: CALLER, read: false });
  const e = env(s);
  noSecretIn('overview after upgrade', T.overview(e.owner).body);
  T.setConfig(e.owner, { settings: { messageNotify: 'urgent' } });
  noSecretIn('state after first write', e.st.v); assert.strictEqual(e.st.v.maskV, 1);
});
