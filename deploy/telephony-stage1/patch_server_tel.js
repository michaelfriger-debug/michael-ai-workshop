'use strict';
// Adds the telephony blocks to server.js. Usage: node patch_server_tel.js <in server.js> <out server.js> <constants block> <routes block>
// Pure insertion: nothing in server.js is changed or removed. Refuses unless every anchor matches exactly once,
// voice v3 is present and no telephony code is there yet. Proves the result equals the input plus the two blocks.
const fs = require('fs');
const [, , IN, OUT, C, R] = process.argv;
const stop = (m) => { console.error('patch refused: ' + m); process.exit(1); };
if (!IN || !OUT || !C || !R) stop('usage: in out constants routes');
const src = fs.readFileSync(IN, 'utf8'), bc = fs.readFileSync(C, 'utf8'), br = fs.readFileSync(R, 'utf8');
const count = (s, x) => s.split(x).length - 1;
if (/telephony v1|require\("\.\/telephony\.js"\)|\/api\/tel\//.test(src)) stop('telephony code is already in server.js');
if (count(src, '// voice v3\n') !== 1) stop('voice v3 is not installed (header not found exactly once)');
if (count(src, '// voice v2 route\n') !== 1) stop('voice route block not found exactly once');
const A1 = '\nfunction ttsClean(', A2 = '\n  // ---------- Voice talk routes';
if (count(src, A1) !== 1) stop('anchor "function ttsClean(" not found exactly once');
if (count(src, A2) !== 1) stop('anchor "Voice talk routes" not found exactly once');
if (!bc.startsWith('// ---------- Telephony control plane') || !bc.endsWith('\n') || count(bc, '// telephony v1\n') !== 1) stop('constants block file is not the expected block');
if (!br.startsWith('  // ---------- Telephony routes') || !br.endsWith('}\n\n') || count(br, '// telephony v1 route\n') !== 1) stop('routes block file is not the expected block');
if (/xi-api-key|tool\.token|auth\.token/.test(br)) stop('routes block handles a secret');
const i1 = src.indexOf(A1) + 1;
let out = src.slice(0, i1) + bc + src.slice(i1);
const i2 = out.indexOf(A2) + 1;
out = out.slice(0, i2) + br + out.slice(i2);
if (out.replace(bc, '').replace(br, '') !== src) stop('self-check failed: result is not input + blocks');
if (out.indexOf('// telephony v1\n') > out.indexOf(A1) || out.indexOf('// telephony v1 route') > out.indexOf(A2)) stop('self-check failed: order');
fs.writeFileSync(OUT, out);
console.log('patched: +' + (bc.split('\n').length - 1) + ' constants lines, +' + (br.split('\n').length - 1) + ' route lines, nothing else changed');
