'use strict';
// v3.7 triage: meaning of the text (urgency from content, negation, context) and category. Pure functions: no network, no AI, no cost.
const test = require('node:test'), assert = require('node:assert');
const T = require('../telephony.js');
const run = (text, declared = '', agentCat = '') => {
  const m = { subject: text, text: '', callback: '+972501234567', urgency: declared || 'normal' };
  T.applyTriage(m, { urgency: declared || undefined, category: agentCat || undefined }, 'phone');
  return m;
};
// [text, declared urgency, expected urgency, why]
const URGENCY = [
  // real urgency: must be high
  ['אשתי נפצעה בתאונה, אני בדרך לבית חולים', '', 'high', 'injury + hospital'],
  ['יש שריפה בבניין', '', 'high', 'fire'],
  ['השרת נפל והלקוחות לא יכולים להיכנס', '', 'high', 'system down'],
  ['אני בבית חולים עם אמא, תתקשר אליי', '', 'high', 'at the hospital now'],
  ['אני בבית החולים כבר שעה', '', 'high', 'hospital with the article'],
  ['הילד נעלם מהגן', '', 'high', 'missing child'],
  ['הייתה לי תאונה לפני חמש דקות', '', 'high', 'accident minutes ago is not "past"'],
  ['הוא איבד הכרה', '', 'high', 'life'],
  ['אני צריך שתחזור אליי עד הערב, זה דחוף', '', 'high', 'weak deadline + claim'],
  ['המשטרה התקשרה אליי, זה דחוף', '', 'high', 'weak police + claim'],
  ['תחזור אליי עכשיו, אני צריך תשובה עד הערב', '', 'high', 'two different weak signals'],
  ['לא יכול לדבר כי אשתי נפצעה', '', 'high', '"not" does not reach across "because"'],
  ['הכל בסדר אבל נפצעתי ברגל', '', 'high', '"all fine, BUT injured" stays urgent'],
  ['מבצע על ביטוח, אבל יש שריפה בבניין שלכם', '', 'high', 'real fire inside a pitch'],
  ['רציתי לשאול על הפגישה', 'high', 'high', 'claim only (kept, flagged as claimed)'],
  // not urgent: the dangerous false positives
  ['לא היתה תאונה, רק רציתי לשאול משהו', '', 'normal', 'negated'],
  ['אין שום דבר דחוף, סתם לעדכן', '', 'low', 'explicitly not urgent'],
  ['לא דחוף, כשיהיה לך זמן', 'high', 'low', 'caller declared high but text says not urgent'],
  ['אני לא חושב שזה דחוף', '', 'low', 'negated claim'],
  ['במקרה של שריפה מה עושים בבניין?', '', 'normal', 'hypothetical'],
  ['אם יהיה חירום אני אתקשר', '', 'normal', 'hypothetical'],
  ['כתבתי מאמר על תאונות דרכים', '', 'normal', 'topic, not an event'],
  ['הסרט על שריפה היה מעולה', '', 'normal', 'topic'],
  ['הייתה לנו שריפה לפני שלוש שנים', '', 'normal', 'distant past'],
  ['היתה תאונה קטנה, אין נפגעים, הכל בסדר', '', 'normal', 'resolved'],
  ['השרת נפל אתמול אבל חזר לעבוד', '', 'normal', 'resolved after "but"'],
  ['כמעט נפצעתי אבל הכל בסדר', '', 'normal', 'near miss'],
  ['הוא לא נפצע, הכל טוב', '', 'normal', 'negated injury'],
  ['בית חולים איכילוב ביקש הצעת מחיר', '', 'normal', 'one weak signal about a client'],
  ['תחזור אליי עכשיו', '', 'normal', 'one weak signal'],
  ['המשטרה הייתה כאן פעם בעבר', '', 'normal', 'past'],
  ['הצעה דחופה לזמן מוגבל על הלוואות', 'high', 'normal', 'urgency claim inside a sales pitch'],
  ['האפליקציה לא נטענת ויש שגיאה בהתחברות', '', 'normal', 'support problem, not an emergency'],
];
for (const [text, declared, want, why] of URGENCY) {
  test('urgency [' + why + ']: ' + text, () => {
    const m = run(text, declared);
    assert.strictEqual(m.urgency, want, 'got ' + m.urgency + ' reasons=' + JSON.stringify(m.triage.reasons) + ' src=' + m.triage.urgSource);
  });
}
test('urgency source: content evidence vs a bare claim are told apart (claims are capped for notifications, content is not)', () => {
  assert.strictEqual(run('יש שריפה בבניין').triage.urgSource, 'content');
  assert.strictEqual(run('רציתי לשאול על הפגישה', 'high').triage.urgSource, 'claimed');
  assert.strictEqual(run('בית חולים איכילוב ביקש הצעת מחיר').triage.urgSource, 'weak');
});
test('the agent can never LOWER real urgency: declared low + fire stays high', () => {
  assert.strictEqual(run('יש שריפה בבניין', 'low').urgency, 'high');
});
test('reasons are codes only, never a piece of the message text', () => {
  const m = run('אשתי נפצעה בתאונה ואני בבית החולים');
  for (const r of m.triage.reasons) assert.match(r, /^(?:c|w):[a-z_]+$|^claim$|^resolved$/);
});

// [text, agent category, expected category]
const CATEGORY = [
  ['היי זה אחי, רציתי לבדוק על ארוחת שבת', '', 'personal'],
  ['אני לקוח, רוצה הצעת מחיר ולקבוע פגישה', '', 'work'],
  ['האפליקציה לא נטענת ויש שגיאה בהתחברות', '', 'support'],
  ['תבקש ממנו להתקשר אליי', '', 'message'],
  ['מדבר דני מחברת ביטוח, יש לנו מבצע על ביטוח רכב', '', 'spam'],
  ['מבצע מיוחד, הצעה בלעדית לזמן מוגבל', '', 'spam'],
  ['מבצע על חבילות סלולר', '', 'message'], // one marker alone is not enough for the server to hide it
  ['מבצע על חבילות סלולר', 'spam', 'spam'], // the agent heard the whole call and says spam
  ['הצעת מחיר לפרויקט', 'work', 'work'],
  ['הצעת מחיר לפרויקט', 'urgent', 'work'], // "urgent" is not a category: ignored, derived
  ['מבצע מיוחד, הצעה בלעדית. יש שריפה בבניין', '', 'message'], // real urgency is never filed as spam
  ['יש שריפה בבניין', 'spam', 'message'],
];
for (const [text, agent, want] of CATEGORY) {
  test('category ' + (agent ? '(agent says ' + agent + ') ' : '') + text, () => {
    const m = run(text, '', agent);
    assert.strictEqual(m.category, want);
  });
}
test('"urgent" is rejected as a category and marked, urgency is a separate field', () => {
  const m = run('הצעת מחיר לפרויקט', '', 'urgent');
  assert.strictEqual(m.triage.catInvalid, true); assert.ok(T.TRIAGE_CATS.indexOf('urgent') < 0 && T.TRIAGE_CATS.length === 5);
  assert.ok(['low', 'normal', 'high'].includes(m.urgency));
});
test('action: derived when the agent gave none, kept when valid, enum only (no free text)', () => {
  const m1 = run('תבקש ממנו להתקשר אליי'); assert.strictEqual(m1.action, 'callback');
  const m2 = { subject: 'סתם עדכון', text: '', callback: '' }; T.applyTriage(m2, { action: 'reply' }, 'browser'); assert.strictEqual(m2.action, 'reply');
  const m3 = { subject: 'סתם עדכון', text: '', callback: '' }; T.applyTriage(m3, { action: 'שלח שוטרים' }, 'browser'); assert.ok(['callback', 'reply', 'review', 'info'].includes(m3.action));
  assert.strictEqual(run('יש שריפה בבניין').action, 'callback');
});
test('long or odd text cannot crash or stall the analysis', () => {
  const big = 'אין שום דבר דחוף '.repeat(5000), t0 = Date.now();
  assert.doesNotThrow(() => run(big)); assert.ok(Date.now() - t0 < 500);
  for (const x of ['', null, undefined, '....', ',,,,', '\n\n']) assert.doesNotThrow(() => { const m = { subject: x, text: x, callback: '' }; T.applyTriage(m, {}, 'phone'); });
});
