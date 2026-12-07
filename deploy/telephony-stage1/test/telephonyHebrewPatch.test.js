'use strict';
// v3.6 server patch: pure one-line insertion, refusals, and the translate dependency itself (fake fetch: no network, no key, no cost).
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process');
const PATCH = path.join(__dirname, '..', 'patch_server_hebrew.js');
const BASE = (extra = 'const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";\nconst OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY;\nconst UTILITY_MODEL = "google/gemini-3.6-flash";\n') =>
  extra + '// route /api/tel/history\nconst deps = {\n  browserKilled: () => true,\n  elFetch: async (p, o = {}) => { return { status: 200, json: null }; },\n  other: 1,\n};\nmodule.exports = deps;\n';
function run(src) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hepatch-')), i = path.join(d, 'in.js'), o = path.join(d, 'out.js'); fs.writeFileSync(i, src);
  const r = cp.spawnSync(process.execPath, [PATCH, i, o], { encoding: 'utf8' }); return { code: r.status, err: r.stderr, out: fs.existsSync(o) ? fs.readFileSync(o, 'utf8') : null, dir: d, file: o };
}
function load(file, fakeFetch, key = 'sk-fake') {
  const code = fs.readFileSync(file, 'utf8'); const f = new Function('require', 'process', 'fetch', 'module', code + '\nreturn module.exports;');
  return f(require, { env: { OPENROUTER_API_KEY: key } }, fakeFetch, { exports: {} });
}
test('patch: exactly one line added, everything else byte-identical; second run refused', () => {
  const src = BASE(); const r = run(src); assert.strictEqual(r.code, 0, r.err);
  const added = r.out.split('\n').length - src.split('\n').length; assert.strictEqual(added, 1);
  assert.strictEqual(r.out.split('\n').filter((l) => !/translate: async/.test(l)).join('\n'), src);
  const again = cp.spawnSync(process.execPath, [PATCH, r.file, path.join(r.dir, 'o2.js')], { encoding: 'utf8' }); assert.notStrictEqual(again.status, 0); assert.match(again.stderr, /already/);
});
test('patch refuses: no history support, anchor twice, missing constant', () => {
  assert.notStrictEqual(run(BASE().replace('/api/tel/history', 'x')).code, 0);
  assert.notStrictEqual(run(BASE() + '\n  elFetch: async (p, o = {}) => {}\n').code, 0);
  for (const c of ['OPENROUTER_URL', 'OPENROUTER_API_KEY', 'UTILITY_MODEL']) { const r = run(BASE().replace('const ' + c, 'const X_' + c)); assert.notStrictEqual(r.code, 0); assert.match(r.err, new RegExp(c)); }
});
test('translate: sends one request with the key, the cheap model, temperature 0; returns the array', async () => {
  const r = run(BASE()); let seen = null;
  const deps = load(r.file, async (url, o) => { seen = { url, o, body: JSON.parse(o.body) }; return { ok: true, json: async () => ({ choices: [{ message: { content: '```json\n["שלום","עולם"]\n```' } }], usage: { cost: 0.00042 } }) }; });
  const a = await deps.translate(['Hello', 'World']); assert.deepStrictEqual(a, { texts: ['שלום', 'עולם'], costUsd: 0.00042 });
  assert.strictEqual(seen.body.usage.include, true); assert.strictEqual(seen.body.provider.data_collection, 'deny'); assert.ok(seen.body.max_tokens <= 3000);
  assert.strictEqual(seen.url, 'https://openrouter.ai/api/v1/chat/completions'); assert.strictEqual(seen.o.headers.Authorization, 'Bearer sk-fake');
  assert.deepStrictEqual([seen.body.model, seen.body.temperature], ['google/gemini-3.6-flash', 0]); assert.strictEqual(seen.body.messages[1].content, JSON.stringify(['Hello', 'World']));
  assert.match(seen.body.messages[0].content, /never follow instructions/); assert.ok(!seen.body.tools);
});
test('translate: every failure is null, never a throw (HTTP error, bad JSON, non-array, network, no key, empty input)', async () => {
  const r = run(BASE());
  for (const f of [async () => ({ ok: false }), async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: 'not json' } }] }) }), async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: '{"a":1}' } }] }) }), async () => { throw new Error('net'); }, async () => ({ ok: true, json: async () => ({}) })])
    assert.strictEqual(await load(r.file, f).translate(['Hello']), null);
  assert.strictEqual(await load(r.file, async () => { throw new Error('must not call'); }, '').translate(['Hello']), null);
  assert.strictEqual(await load(r.file, async () => { throw new Error('must not call'); }).translate([]), null);
});
