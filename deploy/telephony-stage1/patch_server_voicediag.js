'use strict';
// Adds the voice-diagnostics routes and their own switch (v3.8) to a server.js that already has the v3.7 triage route.
// Usage: node patch_server_voicediag.js <in> <out>
// Pure insertions: FOUR route lines (list, report, clear, switch; all owner-only inside the /api/tel/ block) and TWO dependency lines
// (voiceDiagOn: file data/tel-voicediag-on, absent = OFF; setVoiceDiag: create/remove that file).
// Refuses unless every anchor matches exactly once and nothing of v3.8 is there yet. Proves the result equals the input plus exactly those six lines.
const fs = require('fs');
const [, , IN, OUT] = process.argv;
const stop = (m) => { console.error('patch refused: ' + m); process.exit(1); };
if (!IN || !OUT) stop('usage: in out');
const src = fs.readFileSync(IN, 'utf8');
const count = (s, x) => s.split(x).length - 1;
const MARK = '// telephony v3.8 voicediag';
const R_ANCHOR = '      else if (M === "POST" && tp === "/api/tel/message") r = TEL.messageEdit(telDeps(req), await json()); // telephony v3.7 triage: owner edit\n';
const D_ANCHOR = '  triageKilled: () => !fs.existsSync(path.join(DATA_DIR, "tel-triage-on")), // telephony v3.7 triage: own switch (absent = OFF)';
const R_NEW = [
  '      else if (M === "GET" && tp === "/api/tel/voice-diag") r = TEL.voiceDiagList(telDeps(req)); ' + MARK + ': list',
  '      else if (M === "POST" && tp === "/api/tel/voice-diag") r = TEL.voiceDiagPost(telDeps(req), await json()); ' + MARK + ': report',
  '      else if (M === "POST" && tp === "/api/tel/voice-diag/clear") r = TEL.voiceDiagClear(telDeps(req)); ' + MARK + ': clear',
  '      else if (M === "POST" && tp === "/api/tel/voice-diag/switch") r = TEL.voiceDiagSwitch(telDeps(req), await json()); ' + MARK + ': switch',
].map((l) => l + '\n').join('');
const D_NEW = '\n  voiceDiagOn: () => fs.existsSync(path.join(DATA_DIR, "tel-voicediag-on")), ' + MARK + ': own switch (absent = OFF)'
  + '\n  setVoiceDiag: (on) => { const f = path.join(DATA_DIR, "tel-voicediag-on"); if (on) fs.writeFileSync(f, ""); else fs.rmSync(f, { force: true }); }, ' + MARK + ': switch writer';
if (!/telephony v3\.7 triage/.test(src)) stop('triage support (v3.7) is not installed');
if (/telephony v3\.8|voiceDiagOn|\/api\/tel\/voice-diag/.test(src)) stop('voice diagnostics are already in server.js');
for (const [n, a] of [['triage route', R_ANCHOR], ['triageKilled dependency', D_ANCHOR]]) if (count(src, a) !== 1) stop(n + ' anchor not found exactly once');
let out = src.replace(R_ANCHOR, () => R_ANCHOR + R_NEW);
const di = out.indexOf(D_ANCHOR), le = out.indexOf('\n', di); // after the whole triageKilled line
out = out.slice(0, le) + D_NEW + out.slice(le);
if (out.replace(R_NEW, '').replace(D_NEW, '') !== src) stop('self-check failed: result is not input + the new lines');
if (out.split('\n').length - src.split('\n').length !== 6) stop('self-check failed: not exactly six lines added');
fs.writeFileSync(OUT, out);
console.log('patched: +4 route lines, +2 dependency lines (diagnostics switch), nothing else changed');
