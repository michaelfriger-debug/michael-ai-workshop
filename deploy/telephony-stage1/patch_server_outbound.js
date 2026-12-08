'use strict';
// Adds owner-approved outbound dialing (v3.9) to a server.js that already has the v3.8 voice-diagnostics routes.
// Usage: node patch_server_outbound.js <in> <out>
// Pure insertions: TWO route lines (resolve a dial command, outbound switch; both owner-only inside the /api/tel/ block) and SEVEN dependency
// lines (outKilled: file data/tel-out-on, absent = OFF; setOutSwitch; readOutboundCfg: telephony/outbound.json; readElevenKey; fetch).
// Refuses unless every anchor matches exactly once and nothing of v3.9 is there yet. Proves the result equals the input plus exactly those lines.
const fs = require('fs');
const [, , IN, OUT] = process.argv;
const stop = (m) => { console.error('patch refused: ' + m); process.exit(1); };
if (!IN || !OUT) stop('usage: in out');
const src = fs.readFileSync(IN, 'utf8');
const count = (s, x) => s.split(x).length - 1;
const MARK = '// telephony v3.9 outbound';
const R_ANCHOR = '      else if (M === "POST" && tp === "/api/tel/voice-diag/switch") r = TEL.voiceDiagSwitch(telDeps(req), await json()); // telephony v3.8 voicediag: switch\n';
const D_ANCHOR = '  setVoiceDiag: (on) => { const f = path.join(DATA_DIR, "tel-voicediag-on"); if (on) fs.writeFileSync(f, ""); else fs.rmSync(f, { force: true }); }, // telephony v3.8 voicediag: switch writer';
const R_NEW = [
  '      else if (M === "POST" && tp === "/api/tel/dial/resolve") r = TEL.dialResolve(telDeps(req), await json()); ' + MARK + ': resolve command',
  '      else if (M === "POST" && tp === "/api/tel/switch-out") r = TEL.setOutSwitch(telDeps(req), await json()); ' + MARK + ': switch',
].map((l) => l + '\n').join('');
const D_NEW = [
  '  outKilled: () => !fs.existsSync(path.join(DATA_DIR, "tel-out-on")), ' + MARK + ': own switch (absent = OFF)',
  '  setOutSwitch: (on) => { const f = path.join(DATA_DIR, "tel-out-on"); if (on) fs.writeFileSync(f, ""); else fs.rmSync(f, { force: true }); }, ' + MARK + ': switch writer',
  '  readOutboundCfg: () => { try { return fs.readFileSync(path.join(process.env.MAI_TEL_SECRETS_DIR || "/opt/michael-ai/telephony", "outbound.json"), "utf8"); } catch { return null; } }, ' + MARK + ': agent + number ids (absent = not configured)',
  '  readElevenKey: () => fs.readFileSync(TTS_KEY_FILE, "utf8"), ' + MARK + ': ElevenLabs key (never leaves the server)',
  '  fetch: (u, o) => fetch(u, o), ' + MARK + ': provider call',
].map((l) => '\n' + l).join('');
if (!/telephony v3\.8 voicediag/.test(src)) stop('voice diagnostics (v3.8) are not installed');
if (/telephony v3\.9|outKilled|\/api\/tel\/switch-out/.test(src)) stop('outbound support is already in server.js');
if (!/TTS_KEY_FILE/.test(src)) stop('TTS_KEY_FILE is not defined in server.js');
for (const [n, a] of [['voicediag switch route', R_ANCHOR], ['setVoiceDiag dependency', D_ANCHOR]]) if (count(src, a) !== 1) stop(n + ' anchor not found exactly once');
let out = src.replace(R_ANCHOR, () => R_ANCHOR + R_NEW);
const di = out.indexOf(D_ANCHOR), le = out.indexOf('\n', di);
out = out.slice(0, le) + D_NEW + out.slice(le);
if (out.replace(R_NEW, '').replace(D_NEW, '') !== src) stop('self-check failed: result is not input + the new lines');
if (out.split('\n').length - src.split('\n').length !== 7) stop('self-check failed: not exactly seven lines added');
fs.writeFileSync(OUT, out);
console.log('patched: +2 route lines, +5 dependency lines (outbound), nothing else changed');
