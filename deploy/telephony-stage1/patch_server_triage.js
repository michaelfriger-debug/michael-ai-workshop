'use strict';
// Adds the triage route and its own switch (v3.7) to a server.js that already has the v3.5 pending-message route. Usage: node patch_server_triage.js <in> <out>
// Pure insertions: ONE route line (owner edit of category/urgency/action) and ONE dependency line (switch file data/tel-triage-on, absent = OFF).
// Refuses unless every anchor matches exactly once and nothing of v3.7 is there yet. Proves the result equals the input plus exactly those two lines.
const fs = require('fs');
const [, , IN, OUT] = process.argv;
const stop = (m) => { console.error('patch refused: ' + m); process.exit(1); };
if (!IN || !OUT) stop('usage: in out');
const src = fs.readFileSync(IN, 'utf8');
const count = (s, x) => s.split(x).length - 1;
const R_ANCHOR = '      else if (M === "POST" && tp === "/api/tel/delete") r = TEL.remove(telDeps(req), await json());\n';
const D_ANCHOR = '  browserKilled: () => !fs.existsSync(path.join(DATA_DIR, "tel-browser-on")),';
const R_NEW = '      else if (M === "POST" && tp === "/api/tel/message") r = TEL.messageEdit(telDeps(req), await json()); // telephony v3.7 triage: owner edit\n';
const D_NEW = '\n  triageKilled: () => !fs.existsSync(path.join(DATA_DIR, "tel-triage-on")), // telephony v3.7 triage: own switch (absent = OFF)';
if (!/\/api\/tel\/pending/.test(src)) stop('pending-message support (v3.5) is not installed');
if (/telephony v3\.7|\/api\/tel\/message"|triageKilled/.test(src)) stop('triage support is already in server.js');
for (const [n, a] of [['delete route', R_ANCHOR], ['browserKilled dependency', D_ANCHOR]]) if (count(src, a) !== 1) stop(n + ' anchor not found exactly once');
let out = src.replace(R_ANCHOR, R_ANCHOR + R_NEW);
const di = out.indexOf(D_ANCHOR), le = out.indexOf('\n', di); // after the whole browserKilled line
out = out.slice(0, le) + D_NEW + out.slice(le);
if (out.replace(R_NEW, '').replace(D_NEW, '') !== src) stop('self-check failed: result is not input + the new lines');
fs.writeFileSync(OUT, out);
console.log('patched: +1 route line, +1 dependency line (triage switch), nothing else changed');
