// patch_server_v2.js <live server.js (voice v1)> <output>: upgrades the two voice blocks of server.js to v2 on a COPY. Read-only on the input.
// Replaces exactly the two v1 blocks (same text the v1 installer inserted) and nothing else. Every block must match exactly once,
// otherwise nothing is written and the exit code is 2. Exit 3 = already v2.
const fs = require('fs');
const [, , inp, out] = process.argv;
if (!inp || !out) { console.error('usage: node patch_server_v2.js <server.js> <output>'); process.exit(64); }
let s = fs.readFileSync(inp, 'utf8');
const before = s.length;
if (s.includes('// voice v2\n') || s.includes('// voice v2 route')) { console.error('ALREADY V2'); process.exit(3); }
const B1 = String.raw`// ---------- Voice talk with Hermes (ElevenLabs agent, signed URL only) ---------- // voice v1
const VOICE = require("./voice-session.js");
const VOICE_STATE_FILE = path.join(DATA_DIR, "voice-usage.json");
const VOICE_ON_FILE = path.join(DATA_DIR, "voice-on"); // feature is OFF unless this file exists (instant stop = delete it)
const voiceDeps = (req) => {
  return {
    headers: req.headers, now: Date.now(), day: new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jerusalem" }),
    readToken: () => fs.readFileSync(process.env.MAI_API_WRITE_TOKEN_FILE || "/opt/michael-ai/api-write.token", "utf8"),
    killed: () => !fs.existsSync(VOICE_ON_FILE),
    readKey: () => fs.readFileSync(TTS_KEY_FILE, "utf8"),
    readState: () => { try { return JSON.parse(fs.readFileSync(VOICE_STATE_FILE, "utf8")); } catch { return null; } },
    writeState: s => fs.writeFileSync(VOICE_STATE_FILE, JSON.stringify(s)),
    fetchSigned: async (key, agentId) => {
      const ctrl = new AbortController(), t = setTimeout(() => ctrl.abort(), 10000);
      try {
        const r = await fetch("https://api.elevenlabs.io/v1/convai/conversation/get-signed-url?agent_id=" + encodeURIComponent(agentId), { headers: { "xi-api-key": key }, signal: ctrl.signal });
        if (!r.ok) { console.error("voice upstream status:", r.status); return { status: r.status }; }
        const j = await r.json();
        return { status: 200, signedUrl: j && j.signed_url };
      } finally { clearTimeout(t); }
    }
  };
};
`;
const C1 = String.raw`// ---------- Voice talk with Hermes (ElevenLabs agent, signed URL only, long calls + minute budgets) ---------- // voice v2
const VOICE = require("./voice-session.js");
const VOICE_STATE_FILE = path.join(DATA_DIR, "voice-usage.json");
const VOICE_LIMITS_FILE = path.join(DATA_DIR, "voice-limits.json"); // optional; missing = 3-minute trial
const VOICE_ON_FILE = path.join(DATA_DIR, "voice-on"); // feature is OFF unless this file exists (instant stop = delete it)
const voiceDeps = (req) => {
  return {
    headers: req.headers, now: Date.now(), day: new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jerusalem" }),
    readToken: () => fs.readFileSync(process.env.MAI_API_WRITE_TOKEN_FILE || "/opt/michael-ai/api-write.token", "utf8"),
    readLimits: () => JSON.parse(fs.readFileSync(VOICE_LIMITS_FILE, "utf8")),
    log: e => console.log("voice " + JSON.stringify(e)),
    killed: () => !fs.existsSync(VOICE_ON_FILE),
    readKey: () => fs.readFileSync(TTS_KEY_FILE, "utf8"),
    readState: () => { try { return JSON.parse(fs.readFileSync(VOICE_STATE_FILE, "utf8")); } catch { return null; } },
    writeState: s => fs.writeFileSync(VOICE_STATE_FILE, JSON.stringify(s)),
    fetchSigned: async (key, agentId) => {
      const ctrl = new AbortController(), t = setTimeout(() => ctrl.abort(), 10000);
      try {
        const r = await fetch("https://api.elevenlabs.io/v1/convai/conversation/get-signed-url?agent_id=" + encodeURIComponent(agentId), { headers: { "xi-api-key": key }, signal: ctrl.signal });
        if (!r.ok) { console.error("voice upstream status:", r.status); return { status: r.status }; }
        const j = await r.json();
        return { status: 200, signedUrl: j && j.signed_url };
      } finally { clearTimeout(t); }
    }
  };
};
`;
const B2 = String.raw`  // ---------- Voice talk routes (gateway secret + same-origin, see voice-session.js) ---------- // voice v1 route
  if (req.url && req.url.split("?")[0].startsWith("/api/voice/")) {
    const vp = req.url.split("?")[0];
    try {
      let r = null;
      if (req.method === "POST" && vp === "/api/voice/session") r = await VOICE.createSession(voiceDeps(req));
      else if (req.method === "POST" && vp === "/api/voice/ping") r = VOICE.ping(voiceDeps(req));
      else if (req.method === "POST" && vp === "/api/voice/end") r = VOICE.endSession(voiceDeps(req));
      else if (req.method === "GET" && vp === "/api/voice/status") r = VOICE.status(voiceDeps(req));
      if (r) { res.setHeader("Cache-Control", "no-store"); return send(res, r.status, JSON.stringify(r.body)); }
    } catch (err) {
      console.error("voice route error:", err && err.message);
      return send(res, 502, JSON.stringify({ error: "voice_failed" }));
    }
  }

`;
const C2 = String.raw`  // ---------- Voice talk routes (gateway secret + same-origin, see voice-session.js) ---------- // voice v2 route
  if (req.url && req.url.split("?")[0].startsWith("/api/voice/")) {
    const vp = req.url.split("?")[0];
    try {
      let r = null;
      if (req.method === "POST" && vp === "/api/voice/session") r = await VOICE.createSession(voiceDeps(req));
      else if (req.method === "POST" && vp === "/api/voice/ping") r = VOICE.ping(voiceDeps(req));
      else if (req.method === "POST" && vp === "/api/voice/end") r = VOICE.endSession(voiceDeps(req));
      else if (req.method === "POST" && vp === "/api/voice/extend") { let vb = null; try { vb = await readJsonBody(req); } catch { vb = null; } r = VOICE.extend(voiceDeps(req), vb); }
      else if (req.method === "GET" && vp === "/api/voice/status") r = VOICE.status(voiceDeps(req));
      if (r) { res.setHeader("Cache-Control", "no-store"); return send(res, r.status, JSON.stringify(r.body)); }
    } catch (err) {
      console.error("voice route error:", err && err.message);
      return send(res, 502, JSON.stringify({ error: "voice_failed" }));
    }
  }

`;
const E = [['voice-constants', B1, C1], ['voice-routes', B2, C2]];
const bad = E.filter(([, old]) => s.split(old).length - 1 !== 1).map(([n, old]) => n + '=' + (s.split(old).length - 1));
if (bad.length) { console.error('NOTHING CHANGED. Blocks that did not match exactly once: ' + bad.join(', ')); process.exit(2); }
for (const [, old, neu] of E) s = s.replace(old, () => neu);
fs.writeFileSync(out, s, { flag: 'wx' });
console.log('patched copy written: ' + (s.length - before >= 0 ? '+' : '') + (s.length - before) + ' characters, 2 voice blocks upgraded to v2');
