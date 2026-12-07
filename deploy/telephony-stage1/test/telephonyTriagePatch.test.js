'use strict';
// v3.7 server patch: two pure line insertions, refusals, and the owner route reaching messageEdit (fake dependencies, no network).
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process');
const PATCH = path.join(__dirname, '..', 'patch_server_triage.js');
const BASE = '// routes\nfunction route(req, TEL, telDeps, json, M, tp) {\n  let r = null;\n      else if (M === "POST" && tp === "/api/tel/delete") r = TEL.remove(telDeps(req), await json());\n      else if (M === "POST" && tp === "/api/tel/pending") r = TEL.pendingAction(telDeps(req), await json());\n}\nconst deps = {\n  browserKilled: () => !fs.existsSync(path.join(DATA_DIR, "tel-browser-on")),\n  historyKilled: () => 1,\n};\n';
function run(src) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'trpatch-')), i = path.join(d, 'in.js'), o = path.join(d, 'out.js'); fs.writeFileSync(i, src);
  const r = cp.spawnSync(process.execPath, [PATCH, i, o], { encoding: 'utf8' }); return { code: r.status, err: r.stderr, out: fs.existsSync(o) ? fs.readFileSync(o, 'utf8') : null, dir: d, file: o };
}
test('patch: exactly two lines added, everything else byte-identical, second run refused', () => {
  const r = run(BASE); assert.strictEqual(r.code, 0, r.err);
  assert.strictEqual(r.out.split('\n').length - BASE.split('\n').length, 2);
  assert.strictEqual(r.out.split('\n').filter((l) => !/telephony v3\.7/.test(l)).join('\n'), BASE);
  assert.match(r.out, /\/api\/tel\/message"\) r = TEL\.messageEdit/); assert.match(r.out, /triageKilled: \(\) => !fs\.existsSync\(path\.join\(DATA_DIR, "tel-triage-on"\)\)/);
  const again = cp.spawnSync(process.execPath, [PATCH, r.file, path.join(r.dir, 'o2.js')], { encoding: 'utf8' }); assert.notStrictEqual(again.status, 0); assert.match(again.stderr, /already/);
});
test('patch refuses: no pending support, an anchor twice or missing', () => {
  assert.notStrictEqual(run(BASE.replace('/api/tel/pending', 'x')).code, 0);
  assert.notStrictEqual(run(BASE + BASE.split('\n')[3] + '\n').code, 0);
  assert.notStrictEqual(run(BASE.replace('browserKilled', 'other')).code, 0);
});
test('the switch dependency is OFF when the file is absent and ON only when it exists', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trsw-')); const line = run(BASE).out.split('\n').find((l) => /triageKilled/.test(l)).replace(/\/\/.*$/, '').trim().replace(/,$/, '');
  const f = new Function('fs', 'path', 'DATA_DIR', 'return { ' + line + ' }');
  const k = f(fs, path, dir); assert.strictEqual(k.triageKilled(), true);
  fs.writeFileSync(path.join(dir, 'tel-triage-on'), ''); assert.strictEqual(k.triageKilled(), false);
});
