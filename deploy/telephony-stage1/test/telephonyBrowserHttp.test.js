'use strict';
// HTTP test of the browser-message route on the REAL (patched) server.js: blocks are cut out of ../server.js like telephonyHttp.test.js.
// Global fetch is replaced by a fake ElevenLabs: no network, no key, no cost. Skips only if server.js is absent or not yet patched.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), os = require('os'), http = require('http');
const SERVER = path.join(__dirname, '..', 'server.js');
const have = fs.existsSync(SERVER) && /browser-message/.test(fs.readFileSync(SERVER, 'utf8'));
const GW = 'G'.repeat(40), TOOL = 'T'.repeat(40), AGENT = 'agent_2501m8shh0jeetftx3jgemhscsbw';
function harness() {
  const src = fs.readFileSync(SERVER, 'utf8');
  const a1 = src.indexOf('// ---------- Telephony control plane'), b1 = src.indexOf('function ttsClean(', a1);
  const a2 = src.indexOf('  // ---------- Telephony routes'), b2 = src.indexOf('  // ---------- Voice talk routes', a2);
  assert.ok(a1 > 0 && b1 > a1 && a2 > 0 && b2 > a2);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'telbhttp-')), sec = path.join(dir, 'sec'), data = path.join(dir, 'data');
  fs.mkdirSync(sec); fs.mkdirSync(data); fs.writeFileSync(path.join(sec, 'tool.token'), TOOL); fs.writeFileSync(path.join(dir, 'gw.token'), GW); fs.writeFileSync(path.join(dir, 'el.key'), 'sk_fake_value');
  const mod = `'use strict';
const http = require('http'), fs = require('fs'), path = require('path');
module.exports = (env) => {
const DATA_DIR = env.data, TTS_KEY_FILE = env.key;
const sendPushToAll = async (p) => { env.pushes.push(p); };
function send(res, status, body) { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(body); }
${src.slice(a1, b1).replace('require("./telephony.js")', 'require(env.tel)')}
const server = http.createServer(async (req, res) => {
${src.slice(a2, b2)}
  return send(res, 418, JSON.stringify({ error: 'not_telephony' }));
});
return { server, stop: () => clearInterval(TEL_SWEEP) };
};`;
  fs.writeFileSync(path.join(dir, 'h.js'), mod);
  process.env.MAI_TEL_SECRETS_DIR = sec; process.env.MAI_API_WRITE_TOKEN_FILE = path.join(dir, 'gw.token');
  const env = { data, key: path.join(dir, 'el.key'), tel: path.join(__dirname, '..', 'telephony.js'), pushes: [] };
  return { ...require(path.join(dir, 'h.js'))(env), env, dir, data };
}
function req(port, method, p, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: { ...(body !== undefined ? { 'Content-Length': Buffer.byteLength(body) } : {}), ...headers } }, (res) => {
      let d = ''; res.on('data', (c) => { d += c; }); res.on('end', () => { let j = null; try { j = JSON.parse(d); } catch { j = d; } resolve({ status: res.statusCode, body: j }); });
    });
    r.on('error', reject); if (body !== undefined) r.write(body); r.end();
  });
}
const OWNER = (port) => ({ 'x-mcp-token': GW, origin: 'http://127.0.0.1:' + port, host: '127.0.0.1:' + port, 'content-type': 'application/json' });
const TOOLH = { 'x-tel-tool-token': TOOL, 'content-type': 'application/json' };

test('HTTP: browser-message route on the real server.js (switch, auth, verification against fake ElevenLabs, dedupe, key never leaves)', { skip: !have && 'server.js not patched / not present' }, async () => {
  const realFetch = global.fetch; const calls = []; let mode = 'ok';
  global.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    if (mode === 'down') throw new Error('network');
    if (mode === '404') return { ok: false, status: 404, json: async () => ({}) };
    if (mode === '500') return { ok: false, status: 500, json: async () => ({}) };
    const conv = { agent_id: AGENT, metadata: { start_time_unix_secs: Math.floor(Date.now() / 1000) - 30, conversation_initiation_source: mode === 'phone' ? 'sip_trunk' : 'js_sdk' }, transcript: [{ role: 'agent', message: 'שלום' }, { role: 'user', message: 'היי' }] };
    return { ok: true, status: 200, json: async () => conv };
  };
  const h = harness(); await new Promise((r) => h.server.listen(0, '127.0.0.1', r)); const port = h.server.address().port;
  const J = JSON.stringify, body = (id = 'conv_ABCDEFGH12345678') => J({ conversation_id: id, name: 'משה', subject: 'לחזור אליי', urgency: 'normal', callback: '0501234567' });
  try {
    assert.strictEqual((await req(port, 'POST', '/api/tel/tool/browser-message', { headers: { 'content-type': 'application/json' }, body: body() })).status, 401, 'no token');
    assert.strictEqual((await req(port, 'POST', '/api/tel/tool/browser-message', { headers: TOOLH, body: body() })).status, 503, 'switch file absent = OFF');
    assert.strictEqual(calls.length, 0);
    fs.writeFileSync(path.join(h.data, 'tel-browser-on'), '');
    assert.strictEqual((await req(port, 'POST', '/api/tel/tool/browser-message', { headers: TOOLH, body: body() })).status, 503, 'agent id not configured');
    assert.strictEqual((await req(port, 'POST', '/api/tel/config', { headers: OWNER(port), body: J({ settings: { browserAgentId: AGENT } }) })).status, 200);
    const ov = (await req(port, 'GET', '/api/tel/overview', { headers: OWNER(port) })).body; assert.deepStrictEqual(ov.browserMessages, { enabled: true, agentConfigured: true, pending: 0, unverified: 0 }); assert.strictEqual(ov.enabled, false, 'phone service stays OFF');
    mode = 'phone'; assert.strictEqual((await req(port, 'POST', '/api/tel/tool/browser-message', { headers: TOOLH, body: body() })).status, 403, 'phone conversation refused');
    mode = '404'; const p1 = await req(port, 'POST', '/api/tel/tool/browser-message', { headers: TOOLH, body: body('conv_PENDING000000001') }); assert.deepStrictEqual([p1.status, p1.body.pending], [200, true], 'unknown (yet) conversation is kept pending');
    mode = 'down'; assert.strictEqual((await req(port, 'POST', '/api/tel/tool/browser-message', { headers: TOOLH, body: body('conv_PENDING000000002') })).body.pending, true);
    mode = '500'; assert.strictEqual((await req(port, 'POST', '/api/tel/tool/browser-message', { headers: TOOLH, body: body('conv_PENDING000000003') })).body.pending, true); assert.strictEqual((await req(port, 'GET', '/api/tel/overview', { headers: OWNER(port) })).body.pendingMessages.length, 3);
    const pm = (await req(port, 'GET', '/api/tel/overview', { headers: OWNER(port) })).body.pendingMessages; assert.strictEqual(pm.length, 3);
    assert.strictEqual((await req(port, 'POST', '/api/tel/pending', { headers: { 'content-type': 'application/json' }, body: J({ id: pm[0].id, action: 'discard' }) })).status, 401, 'pending decision needs the owner token');
    assert.strictEqual((await req(port, 'POST', '/api/tel/pending', { headers: OWNER(port), body: J({ id: 'nope', action: 'discard' }) })).status, 404);
    assert.strictEqual((await req(port, 'POST', '/api/tel/pending', { headers: OWNER(port), body: J({ id: pm[0].id, action: 'discard' }) })).status, 200);
    assert.strictEqual((await req(port, 'GET', '/api/tel/overview', { headers: OWNER(port) })).body.pendingMessages.length, 2);
    mode = 'ok'; calls.length = 0;
    const r1 = await req(port, 'POST', '/api/tel/tool/browser-message', { headers: TOOLH, body: body() }); assert.strictEqual(r1.status, 200);
    assert.strictEqual(calls.length, 1); assert.ok(calls[0].url.startsWith('https://api.elevenlabs.io/v1/convai/conversations/conv_ABCDEFGH12345678')); assert.strictEqual(calls[0].init.headers['xi-api-key'], 'sk_fake_value');
    const r2 = await req(port, 'POST', '/api/tel/tool/browser-message', { headers: TOOLH, body: body() }); assert.strictEqual(r2.body.duplicate, true); assert.strictEqual(calls.length, 1, 'duplicate does not call ElevenLabs again');
    const msgs = (await req(port, 'GET', '/api/tel/overview', { headers: OWNER(port) })).body.messages; assert.strictEqual(msgs.length, 1); assert.strictEqual(msgs[0].source, 'browser'); assert.strictEqual(msgs[0].name, 'משה');
    assert.ok(!JSON.stringify(msgs).includes('sk_fake_value') && !J((await req(port, 'GET', '/api/tel/overview', { headers: OWNER(port) })).body).includes('TTTT'), 'no secret in any response');
    assert.strictEqual((await req(port, 'POST', '/api/tel/tool/browser-message', { headers: TOOLH, body: J({ conversation_id: '../../etc/passwd' }) })).status, 400);
    assert.strictEqual(calls.length, 1, 'bad ids never reach ElevenLabs');
    fs.rmSync(path.join(h.data, 'tel-browser-on')); assert.strictEqual((await req(port, 'POST', '/api/tel/tool/browser-message', { headers: TOOLH, body: body('conv_ZZZZZZZZ99999999') })).status, 503, 'instant stop works');
    assert.strictEqual((await req(port, 'POST', '/api/tel/tool/message', { headers: TOOLH, body: J({ call_id: 'nope' }) })).status, 404, 'the phone tool route is untouched');
  } finally { global.fetch = realFetch; h.stop(); await new Promise((r) => h.server.close(r)); fs.rmSync(h.dir, { recursive: true, force: true }); }
});
