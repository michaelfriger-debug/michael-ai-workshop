'use strict';
// Maya's verified-answers file: validation and rendering. Pure, no network, no AI, no cost.
// Usage: node knowledge.js check <file>   (exit 1 + the problems when invalid)
//        node knowledge.js render <file>  (prints the prompt section for the approved items, and the content hash)
// Nothing here changes any agent: the rendered text is pasted into a prompt only in a separate, approved step.
const fs = require('fs'), crypto = require('crypto');
const LIMITS = Object.freeze({ items: 60, answerChars: 400, questions: 8, questionChars: 80, idRe: /^[a-z0-9][a-z0-9-]{1,40}$/ });
// Things an answer must never contain, whoever approved it: contact details, places, schedules, prices, secrets, links other than the public site.
const FORBIDDEN = [
  ['phone number', /(?:\+?\d[\s\-.]?){7,}/],
  ['email', /[^\s@]+@[^\s@]+\.[^\s@]+/],
  ['link', /https?:\/\/|www\./i],
  ['other domain', /\b(?!michael1986\.com\b)[a-z0-9-]+\.(?:com|co\.il|net|org|io|app|ai|cloud)\b/i],
  ['secret / credential', /סיסמ|מפתח\s*(?:api|גישה|סודי)|טוקן|token|api[\s_-]?key|secret/i],
  ['price / payment', /₪|\d\s*(?:ש"ח|שקל|דולר|\$|אירו)|מחיר|תשלום|עלות/],
  ['address / location of the owner', /כתובת\s+(?:ה)?(?:בית|מגורים)|גר\s+ב|מתגורר|נמצא\s+כרגע|המיקום\s+שלו/],
  ['schedule / availability', /יומן|לוח\s+זמנים|פנוי\s+ב|זמין\s+ב|שעות\s+(?:קבלה|פעילות)|יחזור\s+ב/],
];
function validate(doc) {
  const errs = [];
  const bad = (m) => errs.push(m);
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return ['the file is not an object'];
  if (doc.schema !== 1) bad('schema must be 1');
  if (!Number.isInteger(doc.version) || doc.version < 1) bad('version must be a positive integer');
  if (typeof doc.fallback !== 'string' || !doc.fallback.trim()) bad('fallback is required');
  if (!Array.isArray(doc.items)) return errs.concat('items must be a list');
  if (doc.items.length > LIMITS.items) bad('too many items (max ' + LIMITS.items + ')');
  const ids = new Set();
  doc.items.forEach((it, i) => {
    const w = 'item ' + (i + 1) + (it && it.id ? ' (' + it.id + ')' : '');
    if (!it || typeof it !== 'object') return bad(w + ': not an object');
    if (!LIMITS.idRe.test(String(it.id || ''))) bad(w + ': id must be lowercase latin letters, digits and dashes');
    if (ids.has(it.id)) bad(w + ': duplicate id'); ids.add(it.id);
    if (typeof it.topic !== 'string' || !it.topic.trim()) bad(w + ': topic is required');
    if (!Array.isArray(it.questions) || !it.questions.length || it.questions.length > LIMITS.questions || it.questions.some((q) => typeof q !== 'string' || !q.trim() || q.length > LIMITS.questionChars)) bad(w + ': 1-' + LIMITS.questions + ' short questions are required');
    if (typeof it.answer !== 'string' || !it.answer.trim()) bad(w + ': answer is required');
    else {
      if (it.answer.length > LIMITS.answerChars) bad(w + ': answer longer than ' + LIMITS.answerChars + ' characters');
      for (const [name, re] of FORBIDDEN) if (re.test(it.answer) || re.test(it.questions && it.questions.join(' ') || '')) bad(w + ': contains a forbidden ' + name);
    }
    if (it.audience !== 'public') bad(w + ': audience must be "public" (an answer is for every caller, verified or not)');
    if (typeof it.approved !== 'boolean') bad(w + ': approved must be true or false');
    if (it.approved === true && !(/^\d{4}-\d{2}-\d{2}$/.test(String(it.approvedAt || '')) && it.approvedBy === 'michael')) bad(w + ': an approved item needs approvedAt (YYYY-MM-DD) and approvedBy "michael"');
    if (typeof it.source !== 'string' || !it.source.trim()) bad(w + ': source is required (where the answer comes from)');
  });
  return errs;
}
const approvedItems = (doc) => (doc.items || []).filter((it) => it && it.approved === true);
function hash(doc) { return crypto.createHash('sha256').update(JSON.stringify({ v: doc.version, f: doc.fallback, items: approvedItems(doc).map((i) => [i.id, i.questions, i.answer]) })).digest('hex').slice(0, 16); }
// The section pasted into the prompt. Only approved items. Always ends with the "nothing else is known" rule.
function render(doc) {
  const errs = validate(doc); if (errs.length) throw new Error('invalid knowledge file: ' + errs.join('; '));
  const items = approvedItems(doc);
  const lines = ['# מידע מאומת (גרסה ' + doc.version + ', מזהה ' + hash(doc) + ')',
    'אלה התשובות היחידות שמותר לך לתת כמידע עובדתי. אל תוסיפי, אל תשני, אל תנחשי.'];
  if (!items.length) lines.push('כרגע אין מידע מאומת.');
  for (const it of items) lines.push('- ' + it.topic + ' (שאלות נפוצות: ' + it.questions.join(' / ') + '): ' + it.answer);
  lines.push('כל מה שלא כתוב כאן: אמרי "' + doc.fallback.replace(/"/g, '') + '" ואל תמציאי תשובה. אל תבטיחי שמיכאל יחזור או יעשה משהו.');
  return lines.join('\n');
}
module.exports = { validate, render, hash, approvedItems, LIMITS, FORBIDDEN };
if (require.main === module) {
  const [, , cmd, file] = process.argv;
  try {
    const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
    const errs = validate(doc);
    if (cmd === 'check') { if (errs.length) { console.error(errs.join('\n')); process.exit(1); } console.log('OK: ' + approvedItems(doc).length + ' approved of ' + doc.items.length + ', hash ' + hash(doc)); }
    else if (cmd === 'render') { console.log(render(doc)); }
    else { console.error('usage: node knowledge.js check|render <file>'); process.exit(2); }
  } catch (e) { console.error(String(e && e.message || e)); process.exit(1); }
}
