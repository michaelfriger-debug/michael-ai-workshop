'use strict';
// Maya's verified-answers file: validation, rendering, and the shipped file itself. No network, no AI, no cost.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), cp = require('child_process');
const K = require('../triage/knowledge.js');
const FILE = path.join(__dirname, '..', 'triage', 'maya-knowledge.json');
const ok = () => ({ schema: 1, version: 2, fallback: 'אין לי מידע על זה.', items: [{ id: 'a-1', topic: 'נושא', questions: ['מה זה'], answer: 'תשובה קצרה ובטוחה.', audience: 'public', approved: true, approvedAt: '2026-12-08', approvedBy: 'michael', source: 'מיכאל' }] });
const withAnswer = (a) => { const d = ok(); d.items[0].answer = a; return d; };
test('the shipped file is valid, every item is approved by Michael, and only the existing approved Michael-AI facts are in it', () => {
  const doc = JSON.parse(fs.readFileSync(FILE, 'utf8')); assert.deepStrictEqual(K.validate(doc), []);
  assert.ok(doc.items.every((i) => i.approved === true && i.approvedBy === 'michael' && i.audience === 'public'));
  assert.ok(doc.items.every((i) => /כבר מופיעה בפרומפט הנוכחי/.test(i.source)), 'nothing new was invented: every item comes from the live prompt');
});
test('a valid file passes; the CLI check and render work', () => {
  assert.deepStrictEqual(K.validate(ok()), []);
  const r = cp.spawnSync(process.execPath, [path.join(__dirname, '..', 'triage', 'knowledge.js'), 'render', FILE], { encoding: 'utf8' }); assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /מידע מאומת/); assert.match(r.stdout, /אל תמציאי/);
  const c = cp.spawnSync(process.execPath, [path.join(__dirname, '..', 'triage', 'knowledge.js'), 'check', FILE], { encoding: 'utf8' }); assert.strictEqual(c.status, 0); assert.match(c.stdout, /^OK: 3 approved of 3/);
});
test('forbidden content is rejected: phone numbers, emails, links, other domains, secrets, prices, locations, schedules', () => {
  for (const a of ['התקשרו 050-123-4567', 'שלחו ל x@y.com', 'ראו https://x.co', 'האתר example.com', 'הסיסמה היא 12', 'המחיר 50 ש"ח', 'עולה 20 דולר', 'הוא גר ברחוב הרצל', 'הוא נמצא כרגע בחוץ', 'הוא זמין ביום ראשון', 'בדקו ביומן'])
    assert.ok(K.validate(withAnswer(a)).length > 0, a);
  assert.deepStrictEqual(K.validate(withAnswer('האתר michael1986.com פרטי.')), [], 'the public site is allowed');
});
test('structure is enforced: approval needs a date and Michael, audience public only, unique ids, bounded size', () => {
  let d = ok(); delete d.items[0].approvedAt; assert.ok(K.validate(d).length);
  d = ok(); d.items[0].approvedBy = 'claude'; assert.ok(K.validate(d).length);
  d = ok(); d.items[0].audience = 'verified_only'; assert.ok(K.validate(d).length);
  d = ok(); d.items.push({ ...d.items[0] }); assert.ok(K.validate(d).some((e) => /duplicate/.test(e)));
  assert.ok(K.validate(withAnswer('א'.repeat(401))).length);
  d = ok(); delete d.fallback; assert.ok(K.validate(d).length);
  for (const bad of [null, [], 'x', 5]) assert.ok(K.validate(bad).length);
});
test('render: only approved items; an unapproved draft never reaches the prompt; empty file says there is no verified information; invalid file refuses', () => {
  const d = ok(); d.items.push({ id: 'draft-1', topic: 'טיוטה', questions: ['שאלה'], answer: 'טיוטה לא מאושרת', audience: 'public', approved: false, source: 'x' });
  const t = K.render(d); assert.match(t, /תשובה קצרה/); assert.ok(!/טיוטה לא מאושרת/.test(t));
  const e = ok(); e.items = []; assert.match(K.render(e), /אין מידע מאומת/);
  assert.throws(() => K.render(withAnswer('התקשרו 050-123-4567')), /invalid/);
});
test('hash changes with approved content only, so a prompt can be tied to the exact version', () => {
  const a = ok(), b = ok(); assert.strictEqual(K.hash(a), K.hash(b));
  b.items[0].answer = 'תשובה אחרת.'; assert.notStrictEqual(K.hash(a), K.hash(b));
  const c = ok(); c.items.push({ id: 'draft-1', topic: 't', questions: ['q'], answer: 'x', audience: 'public', approved: false, source: 's' }); assert.strictEqual(K.hash(a), K.hash(c));
});
