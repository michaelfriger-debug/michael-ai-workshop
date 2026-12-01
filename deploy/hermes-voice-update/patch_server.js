// patch_server.js <live server.js> <output>: adds the Hermes voice routes to a COPY of server.js. Read-only on the input.
// Two anchored INSERTIONS (no existing line is changed or removed). Every anchor must match exactly once, otherwise
// nothing is written and the exit code is 2. Exit 3 = already patched.
const fs = require('fs');
const [, , inp, out] = process.argv;
if (!inp || !out) { console.error('usage: node patch_server.js <server.js> <output>'); process.exit(64); }
let s = fs.readFileSync(inp, 'utf8');
const before = s.length;
if (s.includes('// voice v1\n') || s.includes('// voice v1 route')) { console.error('ALREADY PATCHED'); process.exit(3); }

const A1 = 'const TTS_MAX_CHARS = 600, TTS_DAILY_CHARS = 8000, TTS_TIMEOUT_MS = 25000;\n';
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
const A2 = '  // ---------- Push notification routes ----------\n';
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
const E = [['tts-constants', A1, A1 + B1], ['push-routes', A2, B2 + A2]];
const bad = E.filter(([, old]) => s.split(old).length - 1 !== 1).map(([n, old]) => n + '=' + (s.split(old).length - 1));
for (const need of ['function send(res, status, body', 'const TTS_KEY_FILE = "/opt/michael-ai/elevenlabs.key";', 'const DATA_DIR', 'function readJsonBody(']) if (!s.includes(need)) bad.push('missing:' + need);
if (bad.length) { console.error('NOTHING CHANGED. Anchors that did not match exactly once: ' + bad.join(', ')); process.exit(2); }
for (const [, old, neu] of E) s = s.replace(old, () => neu);
fs.writeFileSync(out, s, { flag: 'wx' });
console.log('patched copy written: +' + (s.length - before) + ' characters, 2 insertions');
