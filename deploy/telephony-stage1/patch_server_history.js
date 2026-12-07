'use strict';
// Adds the call-history routes (v3.4) to a server.js that already has browser-message support (v3.3). Usage: node patch_server_history.js <in> <out>
// Pure insertions: 5 route lines, 1 audio-send line, 1 dependency block (3 lines). Refuses unless every anchor matches exactly once and nothing
// of v3.4 is there yet. Proves the result equals the input plus exactly those lines.
const fs = require('fs');
const [, , IN, OUT] = process.argv;
const stop = (m) => { console.error('patch refused: ' + m); process.exit(1); };
if (!IN || !OUT) stop('usage: in out');
const src = fs.readFileSync(IN, 'utf8');
const count = (s, x) => s.split(x).length - 1;
const R_ANCHOR = '      else if (M === "POST" && tp === "/api/tel/delete") r = TEL.remove(telDeps(req), await json());\n';
const D_ANCHOR = '  browserKilled: () => !fs.existsSync(path.join(DATA_DIR, "tel-browser-on")),';
const Q = 'Object.fromEntries(new URL(req.url, "http://localhost").searchParams)';
const R_NEW = '      else if (M === "GET" && tp === "/api/tel/history") r = await TEL.historyList(telDeps(req), ' + Q + '); // telephony v3.4 history\n'
  + '      else if (M === "GET" && tp === "/api/tel/history/get") r = await TEL.historyGet(telDeps(req), ' + Q + ');\n'
  + '      else if (M === "GET" && tp === "/api/tel/history/audio") r = await TEL.historyAudio(telDeps(req), ' + Q + ');\n'
  + '      else if (M === "POST" && tp === "/api/tel/history/delete") r = await TEL.historyDelete(telDeps(req), await json());\n'
  + '      else if (M === "POST" && tp === "/api/tel/pending") r = TEL.pendingAction(telDeps(req), await json()); // telephony v3.5: owner decision on an unverified browser message\n';
const S_NEW = '      if (r && r.audio) { res.writeHead(200, { "Content-Type": r.audio.type, "Content-Length": r.audio.buffer.length, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Content-Disposition": "inline" }); return res.end(r.audio.buffer); } // telephony v3.4 audio: streamed from memory, never stored\n';
const EL = 'elFetch: async (p, o = {}) => { if (!/^\\/v1\\/convai\\/conversations(\\/conv_[A-Za-z0-9]{8,64}(\\/audio)?)?(\\?[A-Za-z0-9_=&%.+-]*)?$/.test(p)) throw new Error("path"); const m = o.method === "DELETE" ? "DELETE" : "GET"; if (m === "DELETE" && !/^\\/v1\\/convai\\/conversations\\/conv_[A-Za-z0-9]{8,64}$/.test(p)) throw new Error("path"); const ctrl = new AbortController(), t = setTimeout(() => ctrl.abort(), 20000); try { const r = await fetch("https://api.elevenlabs.io" + p, { method: m, headers: { "xi-api-key": fs.readFileSync(TTS_KEY_FILE, "utf8").trim() }, signal: ctrl.signal }); if (o.binary) { if (!r.ok) return { status: r.status }; if (Number(r.headers.get("content-length") || 0) > (o.maxBytes || 0)) return { status: 413 }; return { status: r.status, buffer: Buffer.from(await r.arrayBuffer()), type: r.headers.get("content-type") || "" }; } let json = null; if (r.ok && m === "GET") { try { json = await r.json(); } catch { json = null; } } return { status: r.status, json }; } finally { clearTimeout(t); } },';
const D_NEW = '\n  historyKilled: () => !fs.existsSync(path.join(DATA_DIR, "tel-history-on")), historyDeleteOn: () => fs.existsSync(path.join(DATA_DIR, "tel-history-delete-on")), // telephony v3.4: own switches (absent = OFF)\n  ' + EL + '\n';
if (!/telephony v3\.3 browser message/.test(src)) stop('browser message support (v3.3) is not installed');
if (/telephony v3\.4|\/api\/tel\/history/.test(src)) stop('history support is already in server.js');
for (const [n, a] of [['delete route', R_ANCHOR], ['browserKilled dependency', D_ANCHOR]]) if (count(src, a) !== 1) stop(n + ' anchor not found exactly once');
if (!/\bTTS_KEY_FILE\s*=/.test(src)) stop('TTS_KEY_FILE is not defined in server.js');
let out = src.replace(R_ANCHOR, R_ANCHOR + R_NEW + S_NEW); // the audio line sits right after the new routes, before the existing send line
const di = out.indexOf(D_ANCHOR), le = out.indexOf('\n', di); // after the whole browserKilled line
out = out.slice(0, le) + D_NEW.replace(/\n$/, '') + out.slice(le);
if (out.replace(R_NEW, '').replace(S_NEW, '').replace(D_NEW.replace(/\n$/, ''), '') !== src) stop('self-check failed: result is not input + the new lines');
fs.writeFileSync(OUT, out);
console.log('patched: +' + (R_NEW.split('\n').length - 1) + ' route lines, +1 audio line, +2 dependency lines (history switches, elFetch), nothing else changed');
