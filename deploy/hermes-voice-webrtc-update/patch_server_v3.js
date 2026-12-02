// patch_server_v3.js <live server.js (voice v2)> <output>: upgrades the voice constants block of server.js to v3 on a COPY.
// Two exact replacements (header marker v2 -> v3, and a fetchToken dependency added after fetchSigned). Nothing else changes.
// Exit 2 = a block did not match exactly once (nothing written). Exit 3 = already v3.
const fs = require('fs');
const [, , inp, out] = process.argv;
if (!inp || !out) { console.error('usage: node patch_server_v3.js <server.js> <output>'); process.exit(64); }
let s = fs.readFileSync(inp, 'utf8');
const before = s.length;
if (s.includes('// voice v3\n')) { console.error('ALREADY V3'); process.exit(3); }
const A1 = '// ---------- Voice talk with Hermes (ElevenLabs agent, signed URL only, long calls + minute budgets) ---------- // voice v2\n';
const N1 = '// ---------- Voice talk with Hermes (ElevenLabs agent, WebRTC token + signed URL fallback, long calls + minute budgets) ---------- // voice v3\n';
const A2 = String.raw`        return { status: 200, signedUrl: j && j.signed_url };
      } finally { clearTimeout(t); }
    }
  };
};`;
const N2 = String.raw`        return { status: 200, signedUrl: j && j.signed_url };
      } finally { clearTimeout(t); }
    },
    webrtcOnly: () => fs.existsSync(path.join(DATA_DIR, "voice-webrtc-only")), // test switch: no WebSocket fallback
    fetchToken: async (key, agentId) => {
      const ctrl = new AbortController(), t = setTimeout(() => ctrl.abort(), 10000);
      try {
        const r = await fetch("https://api.elevenlabs.io/v1/convai/conversation/token?agent_id=" + encodeURIComponent(agentId), { headers: { "xi-api-key": key }, signal: ctrl.signal });
        if (!r.ok) { console.error("voice token upstream status:", r.status); return { status: r.status }; }
        const j = await r.json();
        return { status: 200, token: j && j.token };
      } finally { clearTimeout(t); }
    }
  };
};`;
const E = [['voice-header', A1, N1], ['voice-deps', A2, N2]];
const bad = E.filter(([, old]) => s.split(old).length - 1 !== 1).map(([n, old]) => n + '=' + (s.split(old).length - 1));
if (bad.length) { console.error('NOTHING CHANGED. Blocks that did not match exactly once: ' + bad.join(', ')); process.exit(2); }
for (const [, old, neu] of E) s = s.replace(old, () => neu);
fs.writeFileSync(out, s, { flag: 'wx' });
console.log('patched copy written: +' + (s.length - before) + ' characters, voice constants upgraded to v3 (WebRTC token)');
