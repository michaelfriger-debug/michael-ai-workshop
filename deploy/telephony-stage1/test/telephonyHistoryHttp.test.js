'use strict';
// HTTP test of the history routes (v3.4) on the REAL (patched) server.js: blocks are cut out of ../server.js like telephonyHttp.test.js.
// Global fetch is replaced by a fake ElevenLabs: no network, no key, no cost. Skips only if server.js is absent or not yet patched.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), os = require('os'), http = require('http');
const SERVER = path.join(__dirname, '..', 'server.js');
const have = fs.existsSync(SERVER) && /api\/tel\/history/.test(fs.readFileSync(SERVER, 'utf8'));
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
      let d = ''; res.setEncoding('latin1'); res.on('data', (c) => { d += c; }); res.on('end', () => { let j = null; try { j = JSON.parse(d); } catch { j = d; } resolve({ status: res.statusCode, body: j, headers: res.headers, raw: d }); });
    });
    r.on('error', reject); if (body !== undefined) r.write(body); r.end();
  });
}
const OWNER = (port) => ({ 'x-mcp-token': GW, origin: 'http://127.0.0.1:' + port, host: '127.0.0.1:' + port, 'content-type': 'application/json' });
const TOOLH = { 'x-tel-tool-token': TOOL, 'content-type': 'application/json' };


const CONV = { agent_id: AGENT, status: 'done', has_audio: true, metadata: { start_time_unix_secs: 1796647392, call_duration_secs: 158, conversation_initiation_source: 'js_sdk' }, analysis: { call_successful: 'success', transcript_summary: 'סיכום' }, transcript: [{ role: 'agent', message: 'שלום', time_in_call_secs: 0 }, { role: 'user', message: 'היי', time_in_call_secs: 3 }] };
const MP3 = Buffer.from('ID3\u0003fake-audio-bytes', 'latin1');
test('HTTP: history routes on the real server.js (switch, auth, list/detail/audio through fake ElevenLabs, binary stream, allow-list, dry-run delete, key never leaves)', { skip: !have && 'server.js not patched / not present' }, async () => {
  const realFetch = global.fetch; const calls = []; let audioMode = 'ok';
  global.fetch = async (url, init) => {
    const u = String(url); calls.push({ url: u, init });
    const j = (o, st = 200) => ({ ok: st < 400, status: st, headers: { get: () => null }, json: async () => o });
    if (/\/audio$/.test(u)) return audioMode === '404' ? { ok: false, status: 404, headers: { get: () => null } } : audioMode === 'big' ? { ok: true, status: 200, headers: { get: (k) => (/length/i.test(k) ? String(99 * 1024 * 1024) : 'audio/mpeg') }, arrayBuffer: async () => { throw new Error('must not download'); } } : { ok: true, status: 200, headers: { get: (k) => (/type/i.test(k) ? 'audio/mpeg' : String(MP3.length)) }, arrayBuffer: async () => MP3.buffer.slice(MP3.byteOffset, MP3.byteOffset + MP3.length) };
    if (init && init.method === 'DELETE') return j({}, 200);
    if (/conversations\?agent_id=/.test(u)) return j({ conversations: [{ conversation_id: 'conv_ABCDEFGH12345678', agent_id: AGENT, start_time_unix_secs: 1796647392, call_duration_secs: 158, status: 'done', call_successful: 'success', call_summary_title: 'כותרת', conversation_initiation_source: 'js_sdk', user_message_count: 4, main_language: 'he', cost_fiat: 0.285 }], has_more: false });
    if (/conversations\/conv_ABCDEFGH12345678$/.test(u)) return j(CONV);
    if (/conversations\/conv_OTHEROTHER999999$/.test(u)) return j({ ...CONV, agent_id: 'agent_ZZZZZZZZZZZZ' });
    return j({}, 404);
  };
  const h = harness(); await new Promise((r) => h.server.listen(0, '127.0.0.1', r)); const port = h.server.address().port, J = JSON.stringify;
  const ID = 'conv_ABCDEFGH12345678', G = (p, hd) => req(port, 'GET', p, { headers: hd || OWNER(port) });
  try {
    assert.strictEqual((await G('/api/tel/history?agent=browser', {})).status, 401, 'no token');
    assert.strictEqual((await G('/api/tel/history?agent=browser')).status, 503, 'switch file absent = OFF'); assert.strictEqual(calls.length, 0);
    fs.writeFileSync(path.join(h.data, 'tel-history-on'), '');
    assert.strictEqual((await G('/api/tel/history?agent=browser')).status, 503, 'agent not configured yet');
    assert.strictEqual((await req(port, 'POST', '/api/tel/config', { headers: OWNER(port), body: J({ settings: { browserAgentId: AGENT } }) })).status, 200);
    const ov = (await G('/api/tel/overview')).body; assert.deepStrictEqual(ov.history, { enabled: true, deleteEnabled: false });
    const l = await G('/api/tel/history?agent=browser'); assert.strictEqual(l.status, 200); assert.strictEqual(l.body.rows[0].id, ID); assert.strictEqual(l.body.rows[0].source, 'web');
    assert.ok(calls[0].url.startsWith('https://api.elevenlabs.io/v1/convai/conversations?agent_id=' + AGENT + '&page_size=30')); assert.strictEqual(calls[0].init.headers['xi-api-key'], 'sk_fake_value');
    const g = await G('/api/tel/history/get?id=' + ID); assert.strictEqual(g.status, 200); assert.strictEqual(g.body.transcript.length, 2); assert.strictEqual(g.body.hasAudio, true);
    const a = await G('/api/tel/history/audio?id=' + ID); assert.strictEqual(a.status, 200);
    assert.strictEqual(a.headers['content-type'], 'audio/mpeg'); assert.strictEqual(a.headers['cache-control'], 'no-store'); assert.strictEqual(a.headers['x-content-type-options'], 'nosniff'); assert.strictEqual(Number(a.headers['content-length']), MP3.length);
    assert.ok(a.raw.startsWith('ID3'), 'bytes streamed as is, not JSON'); assert.ok(!Object.keys(a.headers).some((k) => /set-cookie|location|link/i.test(k)));
    assert.strictEqual((await G('/api/tel/history/audio?id=' + ID, {})).status, 401, 'audio needs the gateway token');
    assert.strictEqual((await G('/api/tel/history/audio?id=conv_OTHEROTHER999999')).status, 404, 'other agent: not found'); assert.strictEqual((await G('/api/tel/history/get?id=conv_OTHEROTHER999999')).status, 404);
    audioMode = '404'; assert.strictEqual((await G('/api/tel/history/audio?id=' + ID)).status, 404, 'missing recording is 404 no_audio');
    audioMode = 'big'; assert.strictEqual((await G('/api/tel/history/audio?id=' + ID)).status, 413, 'oversize refused from the header, never downloaded'); audioMode = 'ok';
    const n = calls.length; assert.strictEqual((await G('/api/tel/history/get?id=../../x')).status, 400); assert.strictEqual((await G('/api/tel/history?agent=browser&cursor=../x')).status, 400); assert.strictEqual(calls.length, n, 'bad input never reaches ElevenLabs');
    const dd = await req(port, 'POST', '/api/tel/history/delete', { headers: OWNER(port), body: J({ id: ID, confirm: true }) }); assert.strictEqual(dd.body.dryRun, true); assert.ok(!calls.some((c) => c.init && c.init.method === 'DELETE'), 'no DELETE sent');
    assert.strictEqual((await req(port, 'POST', '/api/tel/history/delete', { headers: { ...OWNER(port), origin: 'http://evil.example' }, body: J({ id: ID }) })).status, 403);
    const everything = J([l.body, g.body, ov, dd.body]); assert.ok(!everything.includes('sk_fake_value') && !/xi-api-key/.test(everything));
    assert.ok(!fs.readdirSync(h.data).some((f) => /mp3|audio|wav/i.test(f)), 'no audio file in the data folder'); assert.ok(!fs.readFileSync(path.join(h.data, 'telephony.json'), 'utf8').includes('ID3'), 'no audio in the state file');
    fs.rmSync(path.join(h.data, 'tel-history-on')); assert.strictEqual((await G('/api/tel/history/audio?id=' + ID)).status, 503, 'removing the file switches it off at once');
    assert.strictEqual((await G('/api/tel/overview')).status, 200, 'other routes untouched');
  } finally { global.fetch = realFetch; h.stop(); await new Promise((r) => h.server.close(r)); fs.rmSync(h.dir, { recursive: true, force: true }); }
});
