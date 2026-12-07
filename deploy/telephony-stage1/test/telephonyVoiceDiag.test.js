'use strict';
// v3.8 voice diagnostics: off by default, owner-only, re-validated server side, limited in time/count/size, wiped when switched off.
const test = require('node:test'), assert = require('node:assert/strict');
const T = require('../telephony.js');
const GW = 'g'.repeat(40);
function env(opts = {}) {
  let st = null, on = !!opts.on; const e = { sw: [] };
  e.d = (over = {}) => ({
    now: e.now || 1_800_000_000_000, headers: { 'x-mcp-token': GW, origin: 'https://m.test', host: 'm.test' },
    readGatewayToken: () => GW, readState: () => st, writeState: (s) => { st = JSON.parse(JSON.stringify(s)); }, log: () => {},
    voiceDiagOn: () => on, setVoiceDiag: (v) => { on = v; e.sw.push(v); }, push: async () => {}, ...over,
  });
  e.state = () => st; e.on = () => on; return e;
}
const rep = (o = {}) => ({ report: { callId: 'conv_0201m991mgr6ecdrrqjzfkrdhb39', transport: 'webrtc', verdict: 'ok', audio: 'received', mic: 'heard', chunkMetric: 'counted', outputs: 2, visible: true, env: 'android-chrome', seconds: 30, events: [{ t: 0, ev: 'start' }, { t: 1.26, ev: 'connected', d: 'webrtc' }], ...o } });

test('OFF by default: nothing is stored, the report is refused with 503, the overview says disabled', () => {
  const e = env(); const r = T.voiceDiagPost(e.d(), rep());
  assert.equal(r.status, 503); assert.equal(e.state(), null);
  assert.equal(T.overview(e.d()).body.voiceDiag.enabled, false);
});
test('owner only: wrong token 401, foreign origin 403', () => {
  const e = env({ on: true });
  assert.equal(T.voiceDiagPost(e.d({ headers: { 'x-mcp-token': 'x'.repeat(40), origin: 'https://m.test', host: 'm.test' } }), rep()).status, 401);
  assert.equal(T.voiceDiagPost(e.d({ headers: { 'x-mcp-token': GW, origin: 'https://evil.test', host: 'm.test' } }), rep()).status, 403);
  assert.equal(T.voiceDiagList(e.d({ headers: { 'x-mcp-token': 'x'.repeat(40), host: 'm.test' } })).status, 401);
  assert.equal(e.state(), null);
});
test('stores a valid report and lists it; the same call id is replaced, not duplicated', () => {
  const e = env({ on: true });
  assert.equal(T.voiceDiagPost(e.d(), rep()).status, 200);
  assert.equal(T.voiceDiagPost(e.d({ now: e.now = 1_800_000_060_000 }), rep({ verdict: 'browser_playback' })).body.kept, 1);
  const l = T.voiceDiagList(e.d({ headers: { 'x-mcp-token': GW, host: 'm.test', 'sec-fetch-site': 'same-origin' } })).body;
  assert.equal(l.enabled, true); assert.equal(l.sessions.length, 1); assert.equal(l.sessions[0].verdict, 'browser_playback');
});
test('re-validation: unknown events, free text, URLs and tokens are dropped; bad enums are refused', () => {
  const e = env({ on: true });
  const evil = rep({ events: [{ t: 1, ev: 'transcript', d: 'hello' }, { t: 2, ev: 'status', d: 'wss://x.y/z?token=abc' }, { t: 3, ev: 'status', d: 'connected' }, { t: 'x', ev: 'start' }], callId: 'conv_../../etc' });
  assert.equal(T.voiceDiagPost(e.d(), evil).status, 200);
  const s = e.state().vdiag[0];
  assert.deepEqual(s.events, [{ t: 2, ev: 'status' }, { t: 3, ev: 'status', d: 'connected' }]); assert.equal(s.callId, '');
  assert.doesNotMatch(JSON.stringify(e.state()), /token|wss|transcript|hello|etc/);
  assert.equal(T.voiceDiagPost(e.d(), rep({ verdict: 'weird' })).status, 400);
  assert.equal(T.voiceDiagPost(e.d(), { report: 'x' }).status, 400);
});
test('limits: 30 calls max, 3 days max, oversized report refused', () => {
  const e = env({ on: true });
  for (let i = 0; i < 40; i++) { e.now = 1_800_000_000_000 + i * 1000; T.voiceDiagPost(e.d({ now: e.now }), rep({ callId: 'conv_' + String(i).padStart(10, 'a') })); }
  assert.equal(e.state().vdiag.length, 30);
  const later = 1_800_000_000_000 + 4 * 86400000;
  assert.equal(T.voiceDiagList(e.d({ now: later, headers: { 'x-mcp-token': GW, host: 'm.test', 'sec-fetch-site': 'same-origin' } })).body.sessions.length, 0);
  const big = rep({ events: Array.from({ length: 200 }, (_, i) => ({ t: i, ev: 'status', d: 'x'.repeat(40) })) });
  assert.equal(T.voiceDiagPost(e.d(), big).status, 200); assert.ok(JSON.stringify(e.state().vdiag[0]).length <= 8192);
  assert.ok(e.state().vdiag[0].events.length <= 60);
});
test('switch: ON/OFF from the admin screen; OFF wipes everything stored and later reports are refused', () => {
  const e = env({ on: true }); T.voiceDiagPost(e.d(), rep());
  assert.equal(e.state().vdiag.length, 1);
  const r = T.voiceDiagSwitch(e.d(), { on: false }); assert.equal(r.status, 200); assert.equal(e.on(), false); assert.deepEqual(e.state().vdiag, []);
  assert.equal(T.voiceDiagPost(e.d(), rep()).status, 503);
  assert.equal(T.voiceDiagSwitch(e.d(), { on: true }).body.enabled, true); assert.equal(e.on(), true);
});
test('clear removes the stored reports and keeps the switch as it is', () => {
  const e = env({ on: true }); T.voiceDiagPost(e.d(), rep()); T.voiceDiagClear(e.d());
  assert.deepEqual(e.state().vdiag, []); assert.equal(e.on(), true);
});
test('a state file without the vdiag key (written by older code) works', () => {
  const e = env({ on: true }); T.voiceDiagPost(e.d(), rep());
  const o = T.overview(e.d()).body; assert.equal(o.voiceDiag.sessions, 1);
});
