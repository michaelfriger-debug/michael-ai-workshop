'use strict';
// Connects phoneOutbound.js to server.js: 2 lines after the telephony sweep, 4 new routes, and 3 edited lines (dial request, dial confirm, end of call).
// Usage: node patch_server.js <in> <out>   exit 0 = written, 2 = already patched, 1 = refused. telephony.js is not changed.
const fs = require('node:fs');
const MARK = '// phone outbound v1';
const EDITS = [
  ['if (TEL_SWEEP.unref) TEL_SWEEP.unref();\n', 'if (TEL_SWEEP.unref) TEL_SWEEP.unref();\n'
    + 'const TOB = require("./phoneOutbound.js").create(TEL); // phone outbound v1: results, summary, history and approval card of outbound calls; inbound events are never handled here\n'
    + 'const TOB_SWEEP = setInterval(() => { if (fs.existsSync(TEL_STATE_FILE)) TOB.sweep(() => telDeps({ headers: {} })).catch(() => {}); }, 20000); if (TOB_SWEEP.unref) TOB_SWEEP.unref(); // phone outbound v1: read-only status checks\n'],
  ['r = TEL.dialRequest(telDeps(req), await json());', 'r = TOB.request(telDeps(req), await json()); // phone outbound v1: single-use approval, number + purpose'],
  ['r = await TEL.dialConfirm(telDeps(req), await json());\n', 'r = await TOB.confirm(telDeps(req), await json()); // phone outbound v1: the only way a call is placed\n'
    + '      else if (M === "POST" && tp === "/api/tel/dial/parse") r = TOB.parse(telDeps(req), await json()); // phone outbound v1: text -> who + why\n'
    + '      else if (M === "GET" && tp === "/api/tel/outbound") r = TOB.list(telDeps(req)); // phone outbound v1: calls and results\n'
    + '      else if (M === "GET" && /^\\/api\\/tel\\/outbound\\/(list|get|audio)$/.test(tp)) r = await TOB.history(telDeps(req), tp.split("/").pop(), Object.fromEntries(new URL(req.url, "http://localhost").searchParams)); // phone outbound v1: history\n'
    + '      else if (M === "POST" && tp === "/api/tel/outbound/delete") r = await TOB.history(telDeps(req), "delete", await json()); // phone outbound v1: history\n'],
  ['r = TEL.postCall(telDeps(req), raw, req.headers); if (phmOn() && r && r.status === 200 && r.body && r.body.ok ', 'r = TOB.postCall(telDeps(req), raw, req.headers) || TEL.postCall(telDeps(req), raw, req.headers); if (phmOn() && r && r.status === 200 && r.body && r.body.ok && !r.body.outbound '],
];
function run(src, back) { let o = src; for (const [a, b] of EDITS) { const [x, y] = back ? [b, a] : [a, b], n = o.split(x).length - 1; if (n !== 1) throw new Error('anchor found ' + n + ' times (expected 1): ' + x.trim().slice(0, 80)); o = o.replace(x, () => y); } return o; }
const patch = (src) => { if (src.includes(MARK)) return { already: true }; const o = run(src); if (run(o, true) !== src) throw new Error('self-check failed'); return { out: o }; };
const unpatch = (src) => run(src, true);
module.exports = { patch, unpatch, MARK, EDITS };
if (require.main === module) { try { const r = patch(fs.readFileSync(process.argv[2], 'utf8')); if (r.already) { console.log('already patched'); process.exit(2); } fs.writeFileSync(process.argv[3], r.out); console.log('patched'); } catch (e) { console.error('REFUSED: ' + e.message); process.exit(1); } }
