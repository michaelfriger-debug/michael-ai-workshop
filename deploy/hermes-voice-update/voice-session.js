'use strict';
// Voice session gate for the ElevenLabs trial agent ("Hermes - ניסוי עברית").
// Pure logic: every dependency is injected, so it is tested with no network and no secrets.
// The browser never sees the API key: it only receives a short-lived signed URL.
// The agent id is fixed here; the client cannot choose another agent.
//
// Server-side protections (all enforced here, not in the browser):
//  - identity: a request counts only with the gateway secret in X-MCP-Token (the reverse proxy adds it after its login check;
//    same proof the /api/team write guard and the video studio use). A typed identity header is never proof. Fails closed.
//  - same-origin check, feature switch (off unless the switch file exists), daily cap, one session at a time, cooldown.
//  - abandoned sessions: the client pings every ~15 s; a session with no ping for 45 s (network lost, browser closed, tab killed)
//    is treated as over, so the slot is free again without any end message. Hard stop at maxSessionMs in all cases.
const crypto = require('crypto');
const AGENT_ID = 'agent_2501m8shh0jeetftx3jgemhscsbw';
const LIMITS = Object.freeze({
  dailySessions: 5,      // same as the agent's own daily_limit on ElevenLabs
  cooldownMs: 15000,     // minimum gap between session starts
  maxSessionMs: 600000,  // same as the agent's max_duration_seconds (10 min)
  signedTtlSec: 900,     // ElevenLabs signed URLs live ~15 min
  pingGraceMs: 45000,    // no ping for this long = abandoned
});

function viaGateway(d) {
  let tok = ''; try { tok = String(d.readToken() || '').trim(); } catch { tok = ''; }
  if (tok.length < 32) return false;
  const A = Buffer.from(String((d.headers || {})['x-mcp-token'] || '')), B = Buffer.from(tok);
  return A.length === B.length && crypto.timingSafeEqual(A, B);
}
function originOk(h) {
  const o = String((h && h.origin) || ''), host = String((h && h.host) || '');
  if (!o || !host) return false;
  try { return new URL(o).host === host; } catch { return false; }
}
function fresh(day, s) {
  if (s && s.day === day) return { day, sessions: s.sessions | 0, activeUntil: s.activeUntil | 0, lastAt: s.lastAt | 0, lastPing: s.lastPing | 0 };
  return { day, sessions: 0, activeUntil: 0, lastAt: 0, lastPing: 0 };
}
// active = inside the 10 minute window AND the client was heard from recently
const isActive = (s, now) => s.activeUntil > now && now - s.lastPing < LIMITS.pingGraceMs;
const out = (status, body) => ({ status, body });
function load(d) { try { return fresh(d.day, d.readState()); } catch { return fresh(d.day, null); } }
function gate(d) {
  if (!viaGateway(d)) return out(401, { error: 'auth' });
  if (!originOk(d.headers)) return out(403, { error: 'origin' });
  return null;
}

// d: { headers, now, day, readToken(), killed(), readKey(), readState(), writeState(s), fetchSigned(key, agentId) }
async function createSession(d) {
  const g = gate(d); if (g) return g;
  let off = true;
  try { off = !!d.killed(); } catch { off = true; } // unreadable switch = stopped (fail closed)
  if (off) return out(503, { error: 'disabled' });
  let key = '';
  try { key = String(d.readKey() || '').trim(); } catch { /* missing */ }
  if (!key) return out(503, { error: 'no_key' });
  const s = load(d);
  if (s.sessions >= LIMITS.dailySessions) return out(429, { error: 'daily_limit' });
  if (isActive(s, d.now)) return out(409, { error: 'busy' });
  if (d.now - s.lastAt < LIMITS.cooldownMs) return out(429, { error: 'cooldown' });
  // Reserve BEFORE the upstream call (so a second request that arrives meanwhile sees "busy" and never reaches upstream).
  // If the reservation cannot be saved, nothing is started.
  s.sessions += 1; s.lastAt = d.now; s.lastPing = d.now; s.activeUntil = d.now + LIMITS.maxSessionMs;
  try { d.writeState(s); } catch { return out(500, { error: 'state' }); }
  let r = null;
  try { r = await d.fetchSigned(key, AGENT_ID); } catch { r = null; }
  if (!r || typeof r.signedUrl !== 'string' || !r.signedUrl) {
    s.activeUntil = 0;
    try { d.writeState(s); } catch { /* keep going */ }
    const bad = r && (r.status === 401 || r.status === 403);
    return out(bad ? 503 : 502, { error: bad ? 'bad_key' : 'upstream' });
  }
  return out(200, { signedUrl: r.signedUrl, maxSeconds: LIMITS.maxSessionMs / 1000, remainingToday: LIMITS.dailySessions - s.sessions });
}

// Heartbeat: keeps a live session alive. active:false tells the client to hang up (expired, ended elsewhere, abandoned).
function ping(d) {
  const g = gate(d); if (g) return g;
  const s = load(d);
  if (!isActive(s, d.now)) return out(200, { active: false });
  s.lastPing = d.now;
  try { d.writeState(s); } catch { return out(500, { error: 'state' }); }
  return out(200, { active: true, secondsLeft: Math.max(0, Math.ceil((s.activeUntil - d.now) / 1000)) });
}

function endSession(d) {
  const g = gate(d); if (g) return g;
  const s = load(d);
  s.activeUntil = 0;
  try { d.writeState(s); } catch { return out(500, { error: 'state' }); }
  return out(200, { ok: true });
}

function status(d) {
  if (!viaGateway(d)) return out(401, { error: 'auth' });
  const s = load(d);
  let off = true;
  try { off = !!d.killed(); } catch { off = true; }
  return out(200, { enabled: !off, remainingToday: Math.max(0, LIMITS.dailySessions - s.sessions), active: isActive(s, d.now), maxSeconds: LIMITS.maxSessionMs / 1000 });
}

module.exports = { AGENT_ID, LIMITS, viaGateway, originOk, createSession, ping, endSession, status };
