'use strict';
// Adds browser-message support to a server.js that already has telephony v1 (v3.2b). Usage: node patch_server_browser.js <in> <out>
// Three pure insertions (one route line, two dependency lines). Refuses unless each anchor matches exactly once and nothing is there yet.
// Proves the result equals the input plus exactly those three lines.
const fs = require('fs');
const [, , IN, OUT] = process.argv;
const stop = (m) => { console.error('patch refused: ' + m); process.exit(1); };
if (!IN || !OUT) stop('usage: in out');
const src = fs.readFileSync(IN, 'utf8');
const count = (s, x) => s.split(x).length - 1;
const R_ANCHOR = '      else if (M === "POST" && tp === "/api/tel/tool/message") r = TEL.takeMessage(telDeps(req), await json());\n';
const D_ANCHOR = '  push: p => sendPushToAll(p),\n';
const R_NEW = '      else if (M === "POST" && tp === "/api/tel/tool/browser-message") r = await TEL.takeBrowserMessage(telDeps(req), await json()); // telephony v3.3 browser message\n';
const K_NEW = '  browserKilled: () => !fs.existsSync(path.join(DATA_DIR, "tel-browser-on")), // telephony v3.3: browser messages have their own switch file (absent = OFF); the phone switch tel-on is not involved\n';
const D_NEW = '  verifyConversation: async (id) => { const ctrl = new AbortController(), t = setTimeout(() => ctrl.abort(), 8000); try { const r = await fetch("https://api.elevenlabs.io/v1/convai/conversations/" + encodeURIComponent(id), { headers: { "xi-api-key": fs.readFileSync(TTS_KEY_FILE, "utf8").trim() }, signal: ctrl.signal }); if (r.status === 404) return null; if (!r.ok) throw new Error("conversation lookup status " + r.status); return TEL.parseConversation(await r.json()); } finally { clearTimeout(t); } }, // telephony v3.3\n';
if (!/telephony v1/.test(src) || count(src, 'telephony v1 route\n') !== 1) stop('telephony v1 is not installed as expected');
if (/browser-message|telephony v3\.3/.test(src)) stop('browser message support is already in server.js');
if (count(src, R_ANCHOR) !== 1) stop('route anchor not found exactly once');
if (count(src, D_ANCHOR) !== 1) stop('dependency anchor not found exactly once');
if (!/\bTTS_KEY_FILE\s*=/.test(src)) stop('TTS_KEY_FILE is not defined in server.js');
let out = src.replace(R_ANCHOR, R_ANCHOR + R_NEW).replace(D_ANCHOR, D_ANCHOR + K_NEW + D_NEW);
if (out.replace(R_NEW, '').replace(K_NEW, '').replace(D_NEW, '') !== src) stop('self-check failed: result is not input + the three lines');
if (out.length !== src.length + R_NEW.length + K_NEW.length + D_NEW.length) stop('self-check failed: length');
fs.writeFileSync(OUT, out);
console.log('patched: +3 lines (1 route, 2 dependencies), nothing else changed');
