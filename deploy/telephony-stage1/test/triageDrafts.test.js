'use strict';
// The prepared (NOT applied) agent drafts must match the server: same category / action / urgency values, the phone and browser tools stay separate.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const T = require('../telephony.js');
const dir = path.join(__dirname, '..', 'triage');
const J = (f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
for (const [f, url, name] of [['el-take-message-triage-phone.json', '/api/tel/tool/message', 'take_message'], ['el-take-message-triage-browser.json', '/api/tel/tool/browser-message', 'take_message_browser']]) {
  test(f + ': enums equal the server enums; urgent is not a category; own endpoint and name (no mixing of the two agents)', () => {
    const tc = J(f).tool_config, p = tc.api_schema.request_body_schema.properties;
    assert.deepStrictEqual(p.category.enum, T.TRIAGE_CATS); assert.deepStrictEqual(p.action.enum, T.TRIAGE_ACTIONS); assert.deepStrictEqual(p.urgency.enum, ['low', 'normal', 'high']);
    assert.ok(!p.category.enum.includes('urgent'));
    assert.ok(tc.api_schema.url.endsWith(url)); assert.strictEqual(tc.name, name);
    assert.ok(!tc.api_schema.request_body_schema.required.includes('category'), 'optional: the server derives it, so an older prompt keeps working');
    assert.match(J(f)._note, /NOT APPLIED|NOT CREATED|DRAFT/);
  });
}
test('prompt drafts are marked as not applied, state the two rules (number is no identity, no invented answers) and never touch the other agent', () => {
  for (const [f, other] of [['PROMPT-phone-triage.md', /agent_2501m8shh0jeetftx3jgemhscsbw\)\s*:\s*שינויי/], ['PROMPT-browser-triage.md', /agent_8001m92cek3sea5shenwnwmmemcn\)\s*:\s*שינויי/]]) {
    const t = fs.readFileSync(path.join(dir, f), 'utf8');
    assert.match(t, /לא הוחלה/); assert.match(t, /אינם הוכחה לזהות|אי אפשר לאמת/); assert.match(t, /אל תמציאי/); assert.ok(!other.test(t));
  }
});
