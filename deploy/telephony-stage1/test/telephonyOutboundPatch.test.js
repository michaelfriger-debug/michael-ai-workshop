'use strict';
// v3.9 server patch: pure line insertions, refusals, the routes reaching the handlers, and the switch dependencies (fake deps, no network).
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process');
const PATCH = path.join(__dirname, '..', 'patch_server_outbound.js');
const ROUTE = '      else if (M === "POST" && tp === "/api/tel/voice-diag/switch") r = TEL.voiceDiagSwitch(telDeps(req), await json()); // telephony v3.8 voicediag: switch\n';
const DEP = '  setVoiceDiag: (on) => { const f = path.join(DATA_DIR, "tel-voicediag-on"); if (on) fs.writeFileSync(f, ""); else fs.rmSync(f, { force: true }); }, // telephony v3.8 voicediag: switch writer';
const BASE = 'const TTS_KEY_FILE = "/k";\n// routes\n      else if (M === "POST" && tp === "/api/tel/delete") r = TEL.remove(telDeps(req), await json());\n' + ROUTE + '      else if (M === "POST" && tp === "/api/tel/dial/request") r = TEL.dialRequest(telDeps(req), await json());\nconst telDeps = (req) => ({\n  killed: () => 1,\n' + DEP + '\n  log: e => 1,\n});\n';
function run(src) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'obpatch-')), i = path.join(d, 'in.js'), o = path.join(d, 'out.js'); fs.writeFileSync(i, src);
  const r = cp.spawnSync(process.execPath, [PATCH, i, o], { encoding: 'utf8' }); return { code: r.status, err: r.stderr, out: fs.existsSync(o) ? fs.readFileSync(o, 'utf8') : null, dir: d, file: o };
}
test('patch: exactly seven lines added, everything else byte-identical, second run refused', () => {
  const r = run(BASE); assert.strictEqual(r.code, 0, r.err);
  assert.strictEqual(r.out.split('\n').length - BASE.split('\n').length, 7);
  assert.strictEqual(r.out.split('\n').filter((l) => !/telephony v3\.9 outbound/.test(l)).join('\n'), BASE);
  for (const p of ['/api/tel/dial/resolve', '/api/tel/switch-out']) assert.ok(r.out.includes(p), p);
  const again = cp.spawnSync(process.execPath, [PATCH, r.file, path.join(r.dir, 'o2.js')], { encoding: 'utf8' }); assert.notStrictEqual(again.status, 0); assert.match(again.stderr, /already/);
});
test('patch refuses: no v3.8, no key file constant, an anchor twice or missing', () => {
  assert.notStrictEqual(run(BASE.split('telephony v3.8 voicediag').join('x')).code, 0);
  assert.notStrictEqual(run(BASE.replace('TTS_KEY_FILE', 'OTHER')).code, 0);
  assert.notStrictEqual(run(BASE + ROUTE).code, 0);
  assert.notStrictEqual(run(BASE.replace('setVoiceDiag', 'other2')).code, 0);
});
test('dependencies: outbound OFF while tel-out-on is absent; setOutSwitch touches only that file; config read is null when absent; key read from the key file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'obsw-')); fs.writeFileSync(path.join(dir, 'key'), 'K\n');
  const lines = run(BASE).out.split('\n').filter((l) => /telephony v3\.9 outbound: (own switch|switch writer|agent|ElevenLabs|provider)/.test(l)).map((l) => l.replace(/\/\/.*$/, '').trim().replace(/,$/, ''));
  assert.strictEqual(lines.length, 5);
  const k = new Function('fs', 'path', 'DATA_DIR', 'TTS_KEY_FILE', 'process', 'return { ' + lines.join(', ') + ' }')(fs, path, dir, path.join(dir, 'key'), { env: { MAI_TEL_SECRETS_DIR: dir } });
  assert.strictEqual(k.outKilled(), true); assert.strictEqual(k.readOutboundCfg(), null);
  k.setOutSwitch(true); assert.strictEqual(k.outKilled(), false); assert.ok(fs.existsSync(path.join(dir, 'tel-out-on')));
  k.setOutSwitch(false); assert.strictEqual(k.outKilled(), true); assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['key']);
  assert.strictEqual(k.readElevenKey().trim(), 'K'); fs.writeFileSync(path.join(dir, 'outbound.json'), '{"a":1}'); assert.strictEqual(k.readOutboundCfg(), '{"a":1}');
});
