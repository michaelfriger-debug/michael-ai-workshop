'use strict';
// v3.7 triage at server level: switch, storage, notifications, owner edit, legacy compatibility, phone/browser separation.
// Fake dependencies only: no network, no ElevenLabs, no AI, no cost.
const test = require('node:test'), assert = require('node:assert');
const T = require('../telephony.js');
const GW = 'g'.repeat(40), TOOL = 't'.repeat(40), WH = 'whsec_' + 'w'.repeat(30);
const OWNER = '+972501111111', MAYA = '+97233000001', VIPNUM = '+972502222222', STRANGER = '+972504444444';
const PHONE = 'agent_8001m92cek3sea5shenwnwmmemcn', BROWSER = 'agent_2501m8shh0jeetftx3jgemhscsbw';
const T0 = Date.UTC(2026, 11, 8, 9, 0, 0);
function env(o = {}) {
  const st = { v: o.state || null, pushes: [], logs: [], triage: o.triage !== false, browser: o.browser !== false, phone: o.phone !== false };
  const d = {
    now: T0, headers: { 'x-tel-tool-token': TOOL }, readGatewayToken: () => GW, readToolToken: () => TOOL, readWebhookSecret: () => WH, readTwilioAuth: () => '',
    killed: () => !st.phone, browserKilled: () => !st.browser, triageKilled: () => !st.triage,
    readState: () => (st.v ? JSON.parse(JSON.stringify(st.v)) : null), writeState: (s) => { st.v = JSON.parse(JSON.stringify(s)); },
    push: async (p) => { st.pushes.push(p); }, log: (e) => st.logs.push(e), adapter: T.sipAdapter(),
    verifyConversation: async () => ({ agentId: BROWSER, startedAt: T0 - 60000, isPhone: false, userTurns: 3 }),
  };
  const owner = { ...d, headers: { 'x-mcp-token': GW, origin: 'https://michael1986.com', host: 'michael1986.com' } };
  assert.strictEqual(T.setConfig(owner, { settings: { ownerNumber: OWNER, mayaNumber: MAYA, phoneAgentId: PHONE, browserAgentId: BROWSER, messageNotify: 'urgent' },
    contacts: [{ number: VIPNUM, name: 'אמא', kind: 'vip' }] }).status, 200);
  return { d, st, owner, own: (h = {}) => ({ ...owner, headers: { ...owner.headers, ...h } }) };
}
let n = 0;
function phoneMsg(e, body, from = STRANGER) {
  n += 1; const id = 'call-' + n;
  if (e.st.v) { for (const c of Object.values(e.st.v.calls)) c.state = 'ended'; e.st.v.usage.callsToday = 0; } // earlier calls are over (one call at a time, 20 a day are existing limits)
  T.init(e.d, { caller_id: from, called_number: MAYA, agent_id: PHONE, call_sid: id, conversation_id: 'conv_p' + n });
  return T.takeMessage(e.d, { call_id: id, conversation_id: 'conv_p' + n, name: 'דני', callback: '', urgency: 'normal', ...body });
}
let bn = 0;
async function browserMsg(e, body) { bn += 1; return T.takeBrowserMessage(e.d, { conversation_id: 'conv_BROW' + String(bn).padStart(8, '0'), name: 'דנה', callback: '', urgency: 'normal', ...body }); }
const flush = () => new Promise((r) => setImmediate(r));
test.beforeEach(() => T._resetTriageMemory());

test('switch OFF: a message is stored and notified exactly as before (no new fields, same push rule)', async () => {
  const e = env({ triage: false });
  phoneMsg(e, { subject: 'יש שריפה בבניין', text: '', urgency: 'normal' });
  phoneMsg(e, { subject: 'שאלה', urgency: 'high' });
  const m = e.st.v.messages;
  assert.strictEqual(m.length, 2);
  for (const x of m) { assert.ok(!('category' in x) && !('triage' in x) && !('action' in x) && !('manual' in x), JSON.stringify(Object.keys(x))); }
  assert.strictEqual(m[0].urgency, 'normal', 'no content reading while OFF'); assert.strictEqual(m[1].urgency, 'high');
  await flush(); assert.strictEqual(e.st.pushes.length, 1, 'only the declared-urgent one pushes, as in v3.6');
  assert.strictEqual(T.overview(e.owner).body.triage.enabled, false);
});

test('switch ON: category, urgency and action are stored separately; content raises urgency the caller did not declare', async () => {
  const e = env();
  phoneMsg(e, { subject: 'אשתי נפצעה בתאונה', urgency: 'normal', category: 'personal' });
  const m = e.st.v.messages[0];
  assert.strictEqual(m.category, 'personal'); assert.strictEqual(m.urgency, 'high'); assert.strictEqual(m.action, 'callback');
  assert.strictEqual(m.triage.urgSource, 'content'); assert.strictEqual(m.triage.catBy, 'agent');
  await flush(); assert.strictEqual(e.st.pushes.length, 1);
});

test('spam: stored in its own category, NO notification (even if the caller claims urgency or the message mentions an emergency word in a pitch), restorable', async () => {
  const e = env();
  phoneMsg(e, { subject: 'הצעה דחופה, מבצע על הלוואות, הטבה בלעדית', urgency: 'high' });
  phoneMsg(e, { subject: 'מבצע על חבילות סלולר', category: 'spam', urgency: 'high' });
  await flush();
  assert.deepStrictEqual(e.st.v.messages.map((m) => m.category), ['spam', 'spam']);
  assert.strictEqual(e.st.pushes.length, 0);
  assert.ok(e.st.v.messages.every((m) => m.urgency !== 'high'), 'a spam pitch is not "high"');
  const ov = T.overview(e.owner).body; assert.strictEqual(ov.messages.filter((m) => m.category === 'spam').length, 2, 'the owner can see them');
  const id = e.st.v.messages[0].id;
  const r = T.messageEdit(e.own(), { id, category: 'message' }); assert.strictEqual(r.status, 200);
  assert.strictEqual(e.st.v.messages.find((m) => m.id === id).category, 'message'); assert.strictEqual(e.st.pushes.length, 0, 'restoring is silent');
  assert.strictEqual(e.st.v.messages.length, 2, 'nothing was deleted');
});

test('real urgency inside a spam-looking message is never filed as spam', async () => {
  const e = env();
  phoneMsg(e, { subject: 'מבצע מיוחד, הצעה בלעדית. יש שריפה בבניין', category: 'spam' });
  const m = e.st.v.messages[0]; assert.notStrictEqual(m.category, 'spam'); assert.strictEqual(m.urgency, 'high');
  await flush(); assert.strictEqual(e.st.pushes.length, 1);
});

test('caller ID is NOT identity: a VIP number and a stranger get the same category and urgency for the same words', async () => {
  const e = env();
  phoneMsg(e, { subject: 'מבצע מיוחד, הצעה בלעדית על הלוואות' }, VIPNUM);
  phoneMsg(e, { subject: 'מבצע מיוחד, הצעה בלעדית על הלוואות' }, STRANGER);
  const [a, b] = e.st.v.messages; assert.strictEqual(a.category, b.category); assert.strictEqual(a.urgency, b.urgency); assert.strictEqual(a.category, 'spam');
  await flush(); assert.strictEqual(e.st.pushes.length, 0, 'a VIP mark does not unlock a notification for spam');
  const f = env(); phoneMsg(f, { subject: 'שאלה על הפגישה' }, VIPNUM); phoneMsg(f, { subject: 'שאלה על הפגישה' }, STRANGER);
  assert.deepStrictEqual([f.st.v.messages[0].category, f.st.v.messages[0].urgency], [f.st.v.messages[1].category, f.st.v.messages[1].urgency]);
});

test('claims and VIP pushes are capped per hour and per day; real content urgency is never silenced; held-back messages are stored and summarized once', async () => {
  const e = env();
  for (let i = 0; i < 20; i++) phoneMsg(e, { subject: 'שאלה מספר ' + i, urgency: 'high' }); // bare claims
  await flush(); assert.strictEqual(e.st.pushes.length, T.TRIAGE.pushPerHour);
  assert.ok(e.st.logs.some((l) => l.ev === 'tel_triage_push_capped'));
  phoneMsg(e, { subject: 'יש שריפה בבניין' }); await flush();
  assert.strictEqual(e.st.pushes.length, T.TRIAGE.pushPerHour + 1, 'a real fire still reaches the owner');
  assert.strictEqual(e.st.v.messages.length, 21, 'capped messages are stored, only the push is skipped');
  // an hour later: ONE summary push for what was held back, then claims may push again
  e.d.now += 3600001; phoneMsg(e, { subject: 'עוד שאלה', urgency: 'high' }); await flush();
  const dg = e.st.pushes.filter((p) => p.tag === 'telmsg-digest'); assert.strictEqual(dg.length, 0, 'digest is sent when the next cap hit happens, not before');
  for (let i = 0; i < 6; i++) phoneMsg(e, { subject: 'שאלה נוספת ' + i, urgency: 'high' }); await flush();
  assert.strictEqual(e.st.pushes.filter((p) => p.tag === 'telmsg-digest').length, 1, 'at most one summary push');
});

test('a spam label can never hide a high-urgency message (agent says spam, content says emergency; overview keeps it out of spam)', async () => {
  const e = env();
  phoneMsg(e, { subject: 'מבצע מיוחד לחברים, הצעה מיוחדת והנחה', text: 'יש שריפה בבניין עכשיו', category: 'spam' }); await flush();
  const m = e.st.v.messages[0]; assert.notStrictEqual(m.category, 'spam'); assert.strictEqual(m.urgency, 'high'); assert.ok(e.st.pushes.length >= 1);
  for (const x of e.st.v.messages) assert.ok(!(x.category === 'spam' && x.urgency === 'high'));
});

test('AI extension is inert: no call without its own switch, no call when triage is OFF, never raises spam, caps hold, manual wins', async () => {
  const e = env(); let calls = 0;
  e.d.triageAi = async () => { calls++; return { urgency: 'high', category: 'work', costUsd: 0.001 }; };
  phoneMsg(e, { subject: 'שאלה רגילה', text: 'רוצה לקבוע פגישה' }); await flush(); await new Promise((r) => setImmediate(r));
  assert.strictEqual(calls, 0, 'dependency present but switch absent: no call');
  e.d.triageAiOn = () => true;
  const id = e.st.v.messages[0].id;
  assert.strictEqual(await T.triageAiRefine(e.d, id), true); assert.strictEqual(calls, 1);
  const m = e.st.v.messages[0]; assert.strictEqual(m.urgency, 'high'); assert.strictEqual(m.triage.urgSource, 'ai'); assert.strictEqual(m.category, 'work');
  // manual wins
  phoneMsg(e, { subject: 'שאלה אחרת', text: 'משהו' }); const id2 = e.st.v.messages[1].id;
  T.messageEdit(e.own(), { id: id2, urgency: 'low' }); calls = 0;
  await T.triageAiRefine(e.d, id2); assert.strictEqual(e.st.v.messages[1].urgency, 'low');
  // daily cap
  e.st.v.usage.triageAiToday = T.TRIAGE_AI.perDay; calls = 0; assert.strictEqual(await T.triageAiRefine(e.d, id2), false); assert.strictEqual(calls, 0);
  // triage switch OFF: nothing
  e.st.v.usage.triageAiToday = 0; e.d.triageKilled = () => true; assert.strictEqual(await T.triageAiRefine(e.d, id), false); assert.strictEqual(calls, 0);
});

test('manual change ALWAYS wins and is never overwritten; reset returns to the automatic values; one edit does not touch other fields', async () => {
  const e = env();
  phoneMsg(e, { subject: 'אשתי נפצעה בתאונה', category: 'personal' });
  const id = e.st.v.messages[0].id;
  assert.strictEqual(T.messageEdit(e.own(), { id, urgency: 'low' }).status, 200);
  let m = e.st.v.messages[0]; assert.strictEqual(m.urgency, 'low'); assert.strictEqual(m.category, 'personal'); assert.strictEqual(m.manual.urgency, true); assert.ok(!m.manual.category);
  // the same call asks again (duplicate tool call) and the post-call recovery path runs: neither may touch the manual value
  T.takeMessage(e.d, { call_id: 'call-' + n, conversation_id: 'conv_p' + n, subject: 'אשתי נפצעה בתאונה', urgency: 'high' });
  assert.strictEqual(e.st.v.messages.length, 1); assert.strictEqual(e.st.v.messages[0].urgency, 'low');
  assert.strictEqual(T.messageEdit(e.own(), { id, category: 'work', action: 'reply' }).status, 200);
  m = e.st.v.messages[0]; assert.deepStrictEqual([m.category, m.urgency, m.action], ['work', 'low', 'reply']);
  assert.strictEqual(T.messageEdit(e.own(), { id, reset: true }).status, 200);
  m = e.st.v.messages[0]; assert.deepStrictEqual([m.category, m.urgency, m.action], ['personal', 'high', 'callback']); assert.ok(!m.manual);
});

test('edit endpoint: owner only, switch gated, strict validation, nothing else can be changed', () => {
  const e = env();
  phoneMsg(e, { subject: 'שאלה על הפגישה', text: 'פרטים' });
  const id = e.st.v.messages[0].id, before = JSON.stringify(e.st.v.messages);
  assert.strictEqual(T.messageEdit({ ...e.owner, headers: {} }, { id, category: 'work' }).status, 401);
  assert.strictEqual(T.messageEdit(e.own({ origin: 'https://evil.example' }), { id, category: 'work' }).status, 403);
  assert.strictEqual(T.messageEdit(e.own({ 'x-tel-tool-token': TOOL, 'x-mcp-token': 'x'.repeat(40) }), { id, category: 'work' }).status, 401, 'the agent tool token is not the owner');
  for (const bad of [{ category: 'urgent' }, { category: 'x' }, { urgency: 'critical' }, { action: 'call the police' }, { id: 'nope', category: 'work' }, { text: 'hacked' }, { subject: 'x' }, { read: true }, { callback: '1' }, {}]) {
    const r = T.messageEdit(e.own(), { id, ...bad }); assert.ok([400, 404].includes(r.status), JSON.stringify(bad) + ' -> ' + r.status);
  }
  assert.strictEqual(T.messageEdit(e.own(), { id: 'nope', category: 'work' }).status, 404);
  assert.strictEqual(JSON.stringify(e.st.v.messages), before, 'rejected edits changed nothing');
  e.st.triage = false; assert.strictEqual(T.messageEdit(e.own(), { id, category: 'work' }).status, 503);
});

test('LEGACY: messages created before v3.7 load unchanged, show as "message", can be edited, and reset restores the original urgency exactly', () => {
  const legacy = { id: 'old-1', callId: 'c1', at: T0 - 86400000, source: 'tool', complete: true, from: STRANGER, name: 'ישן', callback: STRANGER, subject: 'הודעה ישנה', urgency: 'high', text: 'פרטים', read: true };
  const e = env(); const first = JSON.parse(JSON.stringify(e.st.v)); void first;
  const base = T.overview(e.owner); void base;
  e.st.v.messages = [legacy]; const snapshot = JSON.stringify(legacy);
  const ov = T.overview(e.owner).body.messages[0];
  assert.strictEqual(ov.category, 'message'); assert.strictEqual(ov.urgency, 'high'); assert.strictEqual(ov.subject, 'הודעה ישנה');
  assert.strictEqual(JSON.stringify(e.st.v.messages[0]), snapshot, 'viewing / saving the state did not rewrite the old message');
  assert.strictEqual(T.messageEdit(e.own(), { id: 'old-1', urgency: 'low', category: 'spam' }).status, 200);
  assert.strictEqual(e.st.v.messages[0].urgency, 'low');
  assert.strictEqual(T.messageEdit(e.own(), { id: 'old-1', reset: true }).status, 200);
  const m = e.st.v.messages[0]; assert.strictEqual(m.urgency, 'high'); assert.strictEqual(m.category, 'message');
  for (const k of Object.keys(legacy)) assert.deepStrictEqual(m[k], legacy[k], k);
});

test('switching triage OFF afterwards loses nothing: messages stay, spam is no longer special, the old push rule applies again', async () => {
  const e = env();
  phoneMsg(e, { subject: 'מבצע על חבילות סלולר', category: 'spam' }); phoneMsg(e, { subject: 'אשתי נפצעה בתאונה' });
  await flush(); const pushed = e.st.pushes.length;
  e.st.triage = false;
  const ov = T.overview(e.owner).body; assert.strictEqual(ov.triage.enabled, false); assert.strictEqual(ov.messages.length, 2, 'every message is still listed');
  phoneMsg(e, { subject: 'יש שריפה', urgency: 'high' }); await flush(); assert.strictEqual(e.st.pushes.length, pushed + 1);
  assert.ok(!('category' in e.st.v.messages[2]));
});

test('post-call recovery goes through triage too (switch ON) and stays untouched when OFF', () => {
  const crypto = require('crypto');
  for (const on of [true, false]) {
    const e = env({ triage: on }); T.init(e.d, { caller_id: STRANGER, called_number: MAYA, agent_id: PHONE, call_sid: 'rec-1', conversation_id: 'conv_rec1' });
    const raw = JSON.stringify({ type: 'post_call_transcription', data: { agent_id: PHONE, conversation_id: 'conv_rec1', transcript: [{ role: 'user', message: 'היה לנו אסון' }],
      analysis: { transcript_summary: 'המתקשר דיווח על שריפה בבניין', data_collection_results: { subject: { value: 'שריפה בבניין' }, caller_name: { value: 'דני' }, urgency: { value: 'normal' } } }, metadata: { call_duration_secs: 30, cost: 100 } } });
    const t = Math.floor(T0 / 1000), sig = 't=' + t + ',v0=' + crypto.createHmac('sha256', WH).update(t + '.' + raw).digest('hex');
    assert.strictEqual(T.postCall(e.d, raw, { 'elevenlabs-signature': sig }).status, 200);
    const m = e.st.v.messages[0]; assert.ok(m, 'recovered message exists');
    if (on) { assert.strictEqual(m.urgency, 'high'); assert.strictEqual(m.category, 'message'); } else assert.ok(!('category' in m));
  }
});

test('BROWSER path: triaged too, with no phone fields; pending copies keep the triage fields and a spam message promoted later never notifies', async () => {
  const e = env({ phone: false }); // the phone/SIP switch is OFF: browser messages and triage still work
  assert.strictEqual((await browserMsg(e, { subject: 'השרת נפל והלקוחות לא יכולים להיכנס', category: 'support' })).status, 200);
  const m = e.st.v.messages[0]; assert.strictEqual(m.source, 'browser'); assert.strictEqual(m.callId, ''); assert.strictEqual(m.from, '');
  assert.deepStrictEqual([m.category, m.urgency], ['support', 'high']); assert.strictEqual(m.triage.src, 'browser');
  assert.deepStrictEqual(Object.keys(e.st.v.calls), [], 'no call record');
  // not verifiable yet -> pending, later promoted
  e.d.verifyConversation = async () => null;
  const r = await browserMsg(e, { subject: 'מבצע מיוחד, הצעה בלעדית על הלוואות', category: 'spam' }); assert.strictEqual(r.body.pending, true);
  assert.strictEqual(e.st.v.pending[0].category, 'spam'); assert.ok(e.st.v.pending[0].triage);
  e.d.verifyConversation = async () => ({ agentId: BROWSER, startedAt: T0 - 60000, isPhone: false, userTurns: 3 });
  e.d.now = T0 + 120000; await T.sweepPending(e.d); await flush();
  assert.strictEqual(e.st.v.messages.length, 2); assert.strictEqual(e.st.v.messages[1].category, 'spam'); assert.strictEqual(e.st.v.pending.length, 0);
  assert.strictEqual(e.st.pushes.length, 1, 'only the real incident notified, the promoted spam did not');
});

test('SEPARATION: the phone and browser flows use their own switches and tools; triage is its own switch and implies neither', async () => {
  const e = env({ phone: false, browser: false, triage: true });
  assert.strictEqual((await browserMsg(e, { subject: 'שאלה' })).status, 503, 'browser switch OFF: refused although triage is ON');
  e.st.browser = true; e.st.triage = false;
  assert.strictEqual((await browserMsg(e, { subject: 'שאלה' })).status, 200);
  assert.ok(!('category' in e.st.v.messages[0]), 'triage OFF: browser message untouched');
  const ov = T.overview(e.owner).body; assert.strictEqual(ov.browserMessages.enabled, true); assert.strictEqual(ov.triage.enabled, false); assert.strictEqual(ov.enabled, false);
});

test('triage never writes anything but the message itself: no call record, usage counters or contacts change', () => {
  const e = env(); phoneMsg(e, { subject: 'שאלה' }); const s1 = JSON.parse(JSON.stringify(e.st.v));
  const id = e.st.v.messages[0].id; T.messageEdit(e.own(), { id, urgency: 'high' });
  const s2 = e.st.v; assert.deepStrictEqual(s2.calls, s1.calls); assert.deepStrictEqual(s2.usage, s1.usage); assert.deepStrictEqual(s2.contacts, s1.contacts); assert.deepStrictEqual(s2.settings, s1.settings);
});

test('masking still applies before triage: card / ID numbers never reach the stored text or the reasons', () => {
  const e = env(); phoneMsg(e, { subject: 'שאלה על תשלום', text: 'כרטיס האשראי שלי 4580 1234 5678 9010 ומספר זהות 123456789' });
  const m = e.st.v.messages[0]; assert.ok(!/4580|9010|123456789/.test(JSON.stringify(m)));
});

test('push caps survive a server restart (state file), and an old-state file without them works', async () => {
  const e = env();
  for (let i = 0; i < 5; i++) phoneMsg(e, { subject: 'שאלה ' + i, urgency: 'high' });
  await flush(); assert.strictEqual(e.st.pushes.length, T.TRIAGE.pushPerHour);
  assert.strictEqual(e.st.v.triageMem.pushes.length, 5, 'counters are in the stored state');
  // "restart": a brand-new environment object over the same stored state (nothing kept in memory)
  const e2 = env({ state: JSON.parse(JSON.stringify(e.st.v)) }); e2.d.now = T0 + 60000;
  phoneMsg(e2, { subject: 'שאלה אחרי אתחול', urgency: 'high' }); await flush();
  assert.strictEqual(e2.st.pushes.length, 0, 'the cap still holds after the restart');
  assert.strictEqual(e2.st.v.triageMem.held, 1); assert.strictEqual(e2.st.v.messages.length, 6, 'the message is stored');
  phoneMsg(e2, { subject: 'יש שריפה בבניין' }); await flush(); assert.strictEqual(e2.st.pushes.length, 1, 'real urgency is never capped');
  delete e2.st.v.triageMem; phoneMsg(e2, { subject: 'עוד', urgency: 'high' }); // state from before this version: no counters, no crash
  assert.ok(e2.st.v.triageMem);
});

test('overview counts a pending browser message by its state; a record without state is kept and listed, never lost', async () => {
  const e = env(); await T.takeBrowserMessage(e.d, { conversation_id: 'conv_abcdefghijk1', subject: 'x', text: 'y' }); // creates state
  const s0 = e.st.v; const legacy = { id: 'pL', at: T0, subject: 'ישן ללא state', text: 't', tries: 0 }; s0.pending = (s0.pending || []).concat([legacy]);
  const o = T.overview(e.owner).body;
  assert.strictEqual(o.pendingMessages.length, s0.pending.length, 'every stored pending item is listed');
  assert.ok(o.pendingMessages.some((p) => p.id === 'pL'));
  assert.strictEqual(o.browserMessages.pending, s0.pending.filter((p) => p.state === 'pending').length);
});
