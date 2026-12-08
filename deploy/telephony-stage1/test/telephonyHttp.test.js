'use strict';
// Full HTTP test of the telephony wiring: the EXACT constants block and route block are cut out of ../server.js, wrapped in a
// tiny http server with the same helpers, and exercised with real HTTP requests on 127.0.0.1 (ephemeral port).
// No external network: global fetch is replaced by a fake that records Twilio/ElevenLabs calls. Skips only if server.js is absent.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto'), http = require('http');
const SERVER = path.join(__dirname, '..', 'server.js');
const have = fs.existsSync(SERVER);
const GW = 'G'.repeat(40), TOOL = 'T'.repeat(40), WH = 'whsec_' + 'h'.repeat(30), TW = 'twilio_' + 'a'.repeat(30);

function harness() {
  const src = fs.readFileSync(SERVER, 'utf8');
  const a1 = src.indexOf('// ---------- Telephony control plane'), b1 = src.indexOf('function ttsClean(', a1);
  const a2 = src.indexOf('  // ---------- Telephony routes'), b2 = src.indexOf('  // ---------- Voice talk routes', a2);
  assert.ok(a1 > 0 && b1 > a1 && a2 > 0 && b2 > a2, 'telephony blocks found in server.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'telhttp-')), sec = path.join(dir, 'sec'), data = path.join(dir, 'data');
  fs.mkdirSync(sec); fs.mkdirSync(data);
  fs.writeFileSync(path.join(sec, 'tool.token'), TOOL); fs.writeFileSync(path.join(sec, 'elevenlabs-webhook.secret'), WH);
  fs.writeFileSync(path.join(dir, 'gw.token'), GW); fs.writeFileSync(path.join(dir, 'el.key'), 'sk_fake');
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
  const h = require(path.join(dir, 'h.js'))(env);
  return { ...h, env, dir, sec, data };
}
function req(port, method, p, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: { ...(body !== undefined ? { 'Content-Length': Buffer.byteLength(body) } : {}), ...headers } }, (res) => {
      let d = ''; res.on('data', (c) => { d += c; }); res.on('end', () => { let j = null; try { j = JSON.parse(d); } catch { j = d; } resolve({ status: res.statusCode, body: j, headers: res.headers }); });
    });
    r.on('error', reject); if (body !== undefined) r.write(body); r.end();
  });
}
const OWNER = (port) => ({ 'x-mcp-token': GW, origin: 'http://127.0.0.1:' + port, host: '127.0.0.1:' + port, 'content-type': 'application/json' });
const TOOLH = { 'x-tel-tool-token': TOOL, 'content-type': 'application/json' };
const sign = (raw, secret = WH, t = Math.floor(Date.now() / 1000)) => 't=' + t + ',v0=' + crypto.createHmac('sha256', secret).update(t + '.' + raw).digest('hex');

test('HTTP: telephony routes of the real server.js over HTTP (off by default, auth, full flow, webhooks, provider gating)', { skip: !have && 'server.js not present' }, async () => {
  const realFetch = global.fetch; const outbound = []; global.fetch = async (url, init) => { outbound.push({ url: String(url), init }); return { ok: true, json: async () => ({ callSid: 'CA-OUT' }) }; };
  const h = harness(); await new Promise((r) => h.server.listen(0, '127.0.0.1', r)); const port = h.server.address().port;
  try {
    const J = (o) => JSON.stringify(o);
    // OFF by default, everything authenticated
    assert.strictEqual((await req(port, 'GET', '/api/tel/overview')).status, 401);
    assert.strictEqual((await req(port, 'GET', '/api/tel/overview', { headers: { 'x-mcp-token': GW, 'sec-fetch-site': 'same-origin' } })).status, 200, 'same-origin browser GET carries no Origin');
    assert.strictEqual((await req(port, 'GET', '/api/tel/overview', { headers: { 'x-mcp-token': GW, 'sec-fetch-site': 'cross-site' } })).status, 403, 'cross-site read refused');
    assert.strictEqual((await req(port, 'POST', '/api/tel/switch', { headers: { 'x-mcp-token': GW, 'content-type': 'application/json' }, body: '{"on":false}' })).status, 403, 'change without Origin refused');
    const ov = await req(port, 'GET', '/api/tel/overview', { headers: OWNER(port) });
    assert.strictEqual(ov.status, 200); assert.strictEqual(ov.body.enabled, false); assert.strictEqual(ov.body.provider, 'sip'); assert.strictEqual(ov.body.capabilities.serverTransfer, false); assert.strictEqual(ov.headers['cache-control'], 'no-store');
    assert.strictEqual((await req(port, 'POST', '/api/tel/el/init', { headers: { 'content-type': 'application/json' }, body: J({ call_sid: 'X' }) })).status, 401);
    assert.strictEqual((await req(port, 'POST', '/api/tel/el/init', { headers: TOOLH, body: J({ call_sid: 'X', caller_id: '0504444444' }) })).body.dynamic_variables.caller_kind, 'service_off');
    assert.strictEqual((await req(port, 'POST', '/api/tel/el/post', { headers: { 'content-type': 'application/json' }, body: '{}' })).status, 401, 'unsigned post-call');
    assert.strictEqual((await req(port, 'POST', '/api/tel/nope', { headers: TOOLH, body: '{}' })).status, 404);
    assert.strictEqual((await req(port, 'GET', '/api/team')).status, 418, 'non-telephony paths fall through untouched');
    // switch refuses until configured; configure; switch on
    assert.strictEqual((await req(port, 'POST', '/api/tel/switch', { headers: OWNER(port), body: J({ on: true }) })).body.error, 'not_configured');
    assert.strictEqual((await req(port, 'POST', '/api/tel/config', { headers: OWNER(port), body: J({ settings: { ownerNumber: '050-1111111', mayaNumber: '03-3333333' }, contacts: [{ number: '050-2222222', name: 'אמא', kind: 'vip' }] }) })).status, 200);
    assert.strictEqual((await req(port, 'POST', '/api/tel/switch', { headers: OWNER(port), body: J({ on: true }) })).status, 200);
    assert.ok(fs.existsSync(path.join(h.data, 'tel-on')));
    // malformed JSON is handled
    assert.strictEqual((await req(port, 'POST', '/api/tel/tool/screen', { headers: TOOLH, body: '{not json' })).status, 404);
    // inbound flow with no provider configured: approval -> message (no transfer possible)
    assert.strictEqual((await req(port, 'POST', '/api/tel/el/init', { headers: TOOLH, body: J({ call_sid: 'CA1', caller_id: '0502222222', called_number: '033333333' }) })).body.dynamic_variables.caller_kind, 'vip');
    assert.strictEqual((await req(port, 'POST', '/api/tel/tool/screen', { headers: TOOLH, body: J({ call_id: 'CA1', name: 'אמא', reason: 'שאלה' }) })).body.status, 'pending');
    // 1st push: health alert for the call that arrived while the service was OFF (line above); 2nd: the screening request
    assert.strictEqual(h.env.pushes.length, 2); assert.match(String(h.env.pushes[0].title), /כבוי/); assert.strictEqual(h.env.pushes[0].tag, 'telhealth-calls_while_off');
    const dec = (await req(port, 'GET', '/api/tel/overview', { headers: OWNER(port) })).body.calls[0].decision.id;
    assert.strictEqual((await req(port, 'POST', '/api/tel/decide', { headers: OWNER(port), body: J({ call_id: 'CA1', decision_id: dec, action: 'approve' }) })).status, 200);
    const cd = await req(port, 'POST', '/api/tel/tool/decision', { headers: TOOLH, body: J({ call_id: 'CA1' }) });
    assert.strictEqual(cd.body.status, 'take_message'); assert.strictEqual(cd.body.note, 'provider_cannot_transfer');
    assert.strictEqual((await req(port, 'POST', '/api/tel/tool/message', { headers: TOOLH, body: J({ call_id: 'CA1', name: 'אמא', subject: 'תחזור' }) })).status, 200);
    // signed post-call webhook over HTTP, replay refused
    const raw = J({ data: { conversation_id: 'conv_x', metadata: { call_duration_secs: 30, cost_fiat: 0.05, phone_call: { call_sid: 'CA1' } }, analysis: { transcript_summary: 'סיכום' } } });
    const sg = sign(raw);
    assert.strictEqual((await req(port, 'POST', '/api/tel/el/post', { headers: { 'elevenlabs-signature': sign(raw, 'whsec_forged_000000000000000') }, body: raw })).status, 401);
    assert.strictEqual((await req(port, 'POST', '/api/tel/el/post', { headers: { 'elevenlabs-signature': sg }, body: raw })).status, 200);
    assert.strictEqual((await req(port, 'POST', '/api/tel/el/post', { headers: { 'elevenlabs-signature': sg }, body: raw })).body.duplicate, true);
    const ov2 = (await req(port, 'GET', '/api/tel/overview', { headers: OWNER(port) })).body;
    assert.strictEqual(ov2.calls[0].summary, 'סיכום'); assert.strictEqual(ov2.messages.length, 1);
    assert.strictEqual((fs.statSync(path.join(h.data, 'telephony.json')).mode & 0o777).toString(8), '600', 'state file is private');
    // Twilio configured but transfer NOT verified: still message only, no Twilio request
    fs.writeFileSync(path.join(h.sec, 'provider.json'), J({ provider: 'twilio', accountSid: 'AC1', mayaNumber: '+97233333333', publicUrl: 'https://example.test', agentId: 'a', agentPhoneNumberId: 'p' }));
    fs.writeFileSync(path.join(h.sec, 'twilio.auth'), TW);
    assert.strictEqual((await req(port, 'GET', '/api/tel/overview', { headers: OWNER(port) })).body.capabilities.serverTransfer, false);
    await req(port, 'POST', '/api/tel/el/init', { headers: TOOLH, body: J({ call_sid: 'CA2', caller_id: '0504444444' }) });
    await req(port, 'POST', '/api/tel/tool/screen', { headers: TOOLH, body: J({ call_id: 'CA2', name: 'דני', reason: 'x' }) });
    const d2 = (await req(port, 'GET', '/api/tel/overview', { headers: OWNER(port) })).body.calls.find((c) => c.id === 'CA2').decision.id;
    await req(port, 'POST', '/api/tel/decide', { headers: OWNER(port), body: J({ call_id: 'CA2', decision_id: d2, action: 'approve' }) });
    assert.strictEqual((await req(port, 'POST', '/api/tel/tool/decision', { headers: TOOLH, body: J({ call_id: 'CA2' }) })).body.note, 'provider_cannot_transfer');
    assert.strictEqual(outbound.filter((o) => o.url.includes('api.twilio.com')).length, 0, 'no Twilio request without verification');
    // Twilio status webhook: signed with the public URL + path
    const p = { CallSid: 'CA2', CallStatus: 'completed', CallDuration: '12', SequenceNumber: '2' }, form = new URLSearchParams(p).toString();
    const tsig = crypto.createHmac('sha1', TW).update('https://example.test/api/tel/twilio/status' + Object.keys(p).sort().map((k) => k + p[k]).join('')).digest('base64');
    assert.strictEqual((await req(port, 'POST', '/api/tel/twilio/status', { headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-twilio-signature': 'forged' }, body: form })).status, 401);
    assert.strictEqual((await req(port, 'POST', '/api/tel/twilio/status', { headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-twilio-signature': tsig }, body: form })).status, 200);
    // outbound dial over HTTP: two steps, bound to the number, goes to ElevenLabs outbound API with the server key (never returned)
    assert.strictEqual((await req(port, 'POST', '/api/tel/dial/request', { headers: OWNER(port), body: J({ to: '050-6666666' }) })).body.error, 'outbound_disabled', 'v3.9: outbound has its own switch (absent = OFF)');
    fs.writeFileSync(path.join(h.data, 'tel-out-on'), '');
    const rq = await req(port, 'POST', '/api/tel/dial/request', { headers: OWNER(port), body: J({ to: '050-6666666', purpose: 'תור' }) });
    assert.strictEqual(rq.status, 200);
    assert.strictEqual((await req(port, 'POST', '/api/tel/dial/confirm', { headers: OWNER(port), body: J({ approval_id: rq.body.approval_id, to: '050-7777777' }) })).body.error, 'number_mismatch');
    const cf = await req(port, 'POST', '/api/tel/dial/confirm', { headers: OWNER(port), body: J({ approval_id: rq.body.approval_id, to: '050-6666666' }) });
    assert.strictEqual(cf.status, 200); const el = outbound.find((o) => o.url.includes('/v1/convai/twilio/outbound-call'));
    assert.ok(el); assert.strictEqual(JSON.parse(el.init.body).to_number, '+972506666666'); assert.ok(!JSON.stringify(cf.body).includes('sk_fake'));
    // switch off, delete history
    assert.strictEqual((await req(port, 'POST', '/api/tel/switch', { headers: OWNER(port), body: J({ on: false }) })).status, 200); assert.ok(!fs.existsSync(path.join(h.data, 'tel-on')));
    assert.strictEqual((await req(port, 'POST', '/api/tel/delete', { headers: OWNER(port), body: J({ kind: 'all_history' }) })).status, 200);
  } finally { h.stop(); await new Promise((r) => h.server.close(r)); global.fetch = realFetch; fs.rmSync(h.dir, { recursive: true, force: true }); }
});

test('HTTP: an unreadable state file (corrupt JSON) is never replaced by an empty state; a missing file starts fresh', { skip: !have && 'server.js not present' }, async () => {
  const h = harness(); await new Promise((r) => h.server.listen(0, '127.0.0.1', r)); const port = h.server.address().port;
  try {
    const f = path.join(h.data, 'telephony.json'), bad = '{"calls":{"keep":{"id":"keep"}},"messages":[{"id":"m"}] TRUNCATED';
    fs.writeFileSync(f, bad);
    assert.strictEqual((await req(port, 'GET', '/api/tel/overview', { headers: OWNER(port) })).status, 502);
    assert.strictEqual((await req(port, 'POST', '/api/tel/el/init', { headers: TOOLH, body: JSON.stringify({ call_sid: 'X1', caller_id: '0504444444' }) })).status, 502);
    assert.strictEqual((await req(port, 'POST', '/api/tel/config', { headers: OWNER(port), body: JSON.stringify({ settings: { mayaNumber: '03-3333333' } }) })).status, 502);
    assert.strictEqual(fs.readFileSync(f, 'utf8'), bad, 'the unreadable file is left exactly as it was');
    assert.ok(h.env.pushes.some((p) => p.tag === 'telhealth-state'), 'owner alerted');
    fs.unlinkSync(f);
    const ov = await req(port, 'GET', '/api/tel/overview', { headers: OWNER(port) });
    assert.strictEqual(ov.status, 200); assert.deepStrictEqual(ov.body.calls, []);
  } finally { h.stop(); h.server.close(); }
});
