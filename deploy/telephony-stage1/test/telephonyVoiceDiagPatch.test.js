'use strict';
// v3.8 server patch: six pure line insertions, refusals, the routes reaching the handlers, and the switch dependencies (fake deps, no network).
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process');
const PATCH = path.join(__dirname, '..', 'patch_server_voicediag.js');
const ROUTE = '      else if (M === "POST" && tp === "/api/tel/message") r = TEL.messageEdit(telDeps(req), await json()); // telephony v3.7 triage: owner edit\n';
const DEP = '  triageKilled: () => !fs.existsSync(path.join(DATA_DIR, "tel-triage-on")), // telephony v3.7 triage: own switch (absent = OFF)';
const BASE = '// routes\nfunction route(req, TEL, telDeps, json, M, tp) {\n  let r = null;\n      else if (M === "POST" && tp === "/api/tel/delete") r = TEL.remove(telDeps(req), await json());\n' + ROUTE + '}\nconst deps = {\n  browserKilled: () => true,\n' + DEP + '\n  other: 1,\n};\n';
function run(src) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'vdpatch-')), i = path.join(d, 'in.js'), o = path.join(d, 'out.js'); fs.writeFileSync(i, src);
  const r = cp.spawnSync(process.execPath, [PATCH, i, o], { encoding: 'utf8' }); return { code: r.status, err: r.stderr, out: fs.existsSync(o) ? fs.readFileSync(o, 'utf8') : null, dir: d, file: o };
}
test('patch: exactly six lines added, everything else byte-identical, second run refused', () => {
  const r = run(BASE); assert.strictEqual(r.code, 0, r.err);
  assert.strictEqual(r.out.split('\n').length - BASE.split('\n').length, 6);
  assert.strictEqual(r.out.split('\n').filter((l) => !/telephony v3\.8 voicediag/.test(l)).join('\n'), BASE);
  for (const p of ['"GET" && tp === "/api/tel/voice-diag"', '"POST" && tp === "/api/tel/voice-diag"', '/api/tel/voice-diag/clear', '/api/tel/voice-diag/switch']) assert.ok(r.out.includes(p), p);
  const again = cp.spawnSync(process.execPath, [PATCH, r.file, path.join(r.dir, 'o2.js')], { encoding: 'utf8' }); assert.notStrictEqual(again.status, 0); assert.match(again.stderr, /already/);
});
test('patch refuses: no triage support, an anchor twice or missing', () => {
  assert.notStrictEqual(run(BASE.split('telephony v3.7 triage').join('x')).code, 0);
  assert.notStrictEqual(run(BASE + ROUTE).code, 0);
  assert.notStrictEqual(run(BASE.replace('triageKilled', 'other2')).code, 0);
});
test('switch dependencies: OFF while the file is absent, ON when it exists, setVoiceDiag creates/removes only that file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vdsw-')); const lines = run(BASE).out.split('\n').filter((l) => /voiceDiagOn|setVoiceDiag/.test(l)).map((l) => l.replace(/\/\/.*$/, '').trim().replace(/,$/, ''));
  const k = new Function('fs', 'path', 'DATA_DIR', 'return { ' + lines.join(', ') + ' }')(fs, path, dir);
  assert.strictEqual(k.voiceDiagOn(), false);
  k.setVoiceDiag(true); assert.strictEqual(k.voiceDiagOn(), true); assert.deepStrictEqual(fs.readdirSync(dir), ['tel-voicediag-on']);
  k.setVoiceDiag(false); assert.strictEqual(k.voiceDiagOn(), false); assert.deepStrictEqual(fs.readdirSync(dir), []);
});
