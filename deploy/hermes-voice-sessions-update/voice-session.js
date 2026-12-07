'use strict';
// Voice session gate v3.1 (configurable daily session cap, hard ceiling 30; WebRTC token + WebSocket fallback) for the ElevenLabs trial agent ("Hermes - ניסוי עברית") - long calls, minute budgets, usage metering.
// Pure logic: every dependency is injected, so it is tested with no network and no secrets. The browser never sees the API key.
// Everything below is enforced HERE (server side), never only in the browser:
//  - identity (gateway secret in X-MCP-Token), same-origin, feature switch file (off unless data/voice-on exists), daily session cap,
//    one active session, cooldown, abandoned-session release (no ping for 45 s), hard stop at the session deadline.
//  - daily session cap: data/voice-limits.json {dailySessions} (default 5, hard ceiling 30; invalid or missing = 5). Read on every request,
//    so changing the file applies at once with no restart; today's counter is kept. Minute budgets, cooldown and one-active-session are unchanged.
//  - session length: data/voice-limits.json {sessionSeconds, allowExtend, agentMaxSeconds, ...}. A missing/invalid file means the
//    3-minute trial. Config can only LOWER the approved ceilings below, never raise them.
//  - the length never exceeds what the ElevenLabs agent itself allows (agentMaxSeconds = the agent's max_duration_seconds),
//    so the server never promises a call the agent would cut off.
//  - extension to 60 minutes: one explicit POST /api/voice/extend {confirm:true}, only if allowExtend is true in the config.
//  - transport: one reserved session gets BOTH a WebRTC conversation token and a WebSocket signed URL (two free upstream calls,
//    neither starts a call). The browser tries WebRTC first and falls back to the signed URL inside the SAME session, so a
//    fallback never costs a second daily session or hits the cooldown. Either credential alone is enough.
//    WebRTC-only test mode: when d.webrtcOnly() is true (data/voice-webrtc-only exists) no signed URL is requested or
//    returned, so the browser has nothing to fall back to and makes exactly one connection attempt.
//  - minute budgets: 90 min/day and 200 min/month (below the 275 min included in the Creator plan). Seconds are accrued on every
//    ping/end and, for abandoned sessions, up to the last ping + 45 s (conservative).
const crypto = require('crypto');
const AGENT_ID = 'agent_2501m8shh0jeetftx3jgemhscsbw';
const LIMITS = Object.freeze({
  dailySessions: 5,         // default daily session cap (the value used when voice-limits.json has no valid dailySessions)
  maxDailySessions: 30,     // hard ceiling: config can only choose a cap between 1 and this value, never above it
  cooldownMs: 15000,
  pingGraceMs: 45000,
  signedTtlSec: 900,
  trialSessionSec: 180,     // used when the config file is missing or invalid (first experiment)
  maxBaseSessionSec: 1800,  // ceiling for a normal call (30 min)
  extendedMaxSec: 3600,     // ceiling after the explicit extension (60 min)
  warnAfterSec: 1500,       // the client warns after 25 min of talking
  dailySeconds: 90 * 60,
  monthlySeconds: 200 * 60,
  minSessionSec: 30,        // below this much budget left a session is not started
  agentMaxDefault: 600,     // what the agent allows until its max_duration_seconds is raised (config agentMaxSeconds)
  includedMonthlyMin: 275,  // Creator plan included agent minutes (shared by ALL agents of the workspace)
  minuteUsd: 0.08,          // list price of an extra agent minute
  llmUsdPerMinEst: 0.02,    // ESTIMATE of LLM cost per minute; reconcile with the real cost shown by ElevenLabs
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
const num = (v) => (Number.isFinite(v) && v > 0 ? v : 0);
function config(d) {
  let c = null; try { c = d.readLimits ? d.readLimits() : null; } catch { c = null; }
  c = c && typeof c === 'object' ? c : {};
  const clamp = (v, lo, hi, dflt) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.floor(v))) : dflt);
  const agentMax = clamp(c.agentMaxSeconds, 60, LIMITS.extendedMaxSec, LIMITS.agentMaxDefault);
  const wanted = clamp(c.sessionSeconds, 30, LIMITS.maxBaseSessionSec, LIMITS.trialSessionSec);
  return {
    dailySessions: Number.isFinite(c.dailySessions) ? Math.min(LIMITS.maxDailySessions, Math.max(1, Math.floor(c.dailySessions))) : LIMITS.dailySessions,
    baseSec: Math.min(wanted, agentMax),
    extendCapSec: Math.min(LIMITS.extendedMaxSec, agentMax),
    allowExtend: c.allowExtend === true,
    daySec: clamp(c.dailyMinutes * 60, 0, LIMITS.dailySeconds, LIMITS.dailySeconds),
    monthSec: clamp(c.monthlyMinutes * 60, 0, LIMITS.monthlySeconds, LIMITS.monthlySeconds),
    llmUsdPerMin: Number.isFinite(c.llmUsdPerMin) && c.llmUsdPerMin >= 0 ? c.llmUsdPerMin : LIMITS.llmUsdPerMinEst,
  };
}
function fresh(day, s) {
  const month = String(day).slice(0, 7), o = s && typeof s === 'object' ? s : {};
  const sameDay = o.day === day, sameMonth = o.month === month || (o.day && String(o.day).slice(0, 7) === month);
  return {
    day, month,
    sessions: sameDay ? Math.floor(num(o.sessions)) : 0,
    secToday: sameDay ? num(o.secToday) : 0,
    secMonth: sameMonth ? num(o.secMonth) : 0,
    lastAt: num(o.lastAt), lastPing: num(o.lastPing), startAt: num(o.startAt), activeUntil: num(o.activeUntil),
    accruedTo: num(o.accruedTo), extended: o.extended === true, alerted: sameDay && sameMonth && o.alerted ? o.alerted : '',
  };
}
// Adds the talked seconds to the budgets and closes the session when its deadline passed or the client went silent.
function settle(s, now) {
  if (!(s.activeUntil > 0)) return null;
  const upTo = Math.min(now, s.activeUntil, s.lastPing + LIMITS.pingGraceMs);
  if (upTo > s.accruedTo) { const sec = (upTo - s.accruedTo) / 1000; s.secToday += sec; s.secMonth += sec; s.accruedTo = upTo; }
  if (now >= s.activeUntil || now - s.lastPing >= LIMITS.pingGraceMs) {
    const fin = { seconds: Math.round((s.accruedTo - s.startAt) / 1000), extended: s.extended, how: now >= s.activeUntil ? 'deadline' : 'abandoned' };
    s.activeUntil = 0; s.extended = false; return fin;
  }
  return null;
}
const out = (status, body) => ({ status, body });
function load(d) { let raw = null; try { raw = d.readState(); } catch { raw = null; } const s = fresh(d.day, raw); s.fin = settle(s, d.now); return s; }
const persist = (d, s) => { const { fin, ...clean } = s; d.writeState(clean); };
function gate(d) { if (!viaGateway(d)) return out(401, { error: 'auth' }); if (!originOk(d.headers)) return out(403, { error: 'origin' }); return null; }
function log(d, ev) { try { if (d.log) d.log(ev); } catch { /* logging must never break a call */ } }
function usage(s, cfg) {
  const monthMin = s.secMonth / 60, llm = monthMin * cfg.llmUsdPerMin;
  return {
    todayMin: +(s.secToday / 60).toFixed(1), dayCapMin: cfg.daySec / 60, monthMin: +monthMin.toFixed(1), monthCapMin: cfg.monthSec / 60,
    includedMonthMin: LIMITS.includedMonthlyMin, estLlmUsdMonth: +llm.toFixed(2),
    estOverageUsdMonth: +(Math.max(0, monthMin - LIMITS.includedMonthlyMin) * LIMITS.minuteUsd).toFixed(2), costIsEstimate: true,
  };
}
function alerts(s, cfg) {
  const a = [], r = (x, y) => (y > 0 ? x / y : 1);
  const dd = r(s.secToday, cfg.daySec), mm = r(s.secMonth, cfg.monthSec);
  if (dd >= 0.95) a.push('day_95'); else if (dd >= 0.8) a.push('day_80');
  if (mm >= 0.95) a.push('month_95'); else if (mm >= 0.8) a.push('month_80');
  return a;
}
// Logs (once per level) when a budget crosses 80 % / 95 % - this is the early warning before a limit is hit.
function alertCheck(d, s, cfg) {
  const a = alerts(s, cfg).join(',');
  if (a && a !== s.alerted) { s.alerted = a; log(d, { ev: 'budget_alert', alerts: a, ...usage(s, cfg) }); }
}
const finLog = (d, s, cfg) => { if (s.fin) log(d, { ev: 'session_end', ...s.fin, estLlmUsd: +((s.fin.seconds / 60) * cfg.llmUsdPerMin).toFixed(3), ...usage(s, cfg) }); };

// d: { headers, now, day, readToken(), killed(), readKey(), readLimits(), readState(), writeState(s), log(e), fetchSigned(key, agentId), fetchToken(key, agentId), webrtcOnly() }
async function createSession(d) {
  const g = gate(d); if (g) return g;
  let off = true;
  try { off = !!d.killed(); } catch { off = true; }
  if (off) return out(503, { error: 'disabled' });
  let key = '';
  try { key = String(d.readKey() || '').trim(); } catch { /* missing */ }
  if (!key) return out(503, { error: 'no_key' });
  const cfg = config(d), s = load(d);
  finLog(d, s, cfg);
  if (s.sessions >= cfg.dailySessions) return out(429, { error: 'daily_limit' });
  if (s.activeUntil > 0) return out(409, { error: 'busy' });
  if (s.secToday + LIMITS.minSessionSec > cfg.daySec) return out(429, { error: 'daily_minutes' });
  if (s.secMonth + LIMITS.minSessionSec > cfg.monthSec) return out(429, { error: 'monthly_minutes' });
  if (d.now - s.lastAt < LIMITS.cooldownMs) return out(429, { error: 'cooldown' });
  const len = Math.floor(Math.min(cfg.baseSec, cfg.daySec - s.secToday, cfg.monthSec - s.secMonth));
  // Reserve BEFORE the upstream call (a parallel request sees "busy" and never reaches upstream).
  s.sessions += 1; s.lastAt = d.now; s.lastPing = d.now; s.startAt = d.now; s.accruedTo = d.now; s.extended = false; s.activeUntil = d.now + len * 1000;
  try { persist(d, s); } catch { return out(500, { error: 'state' }); }
  const call = async (f) => { if (typeof f !== 'function') return null; try { return await f(key, AGENT_ID); } catch { return null; } };
  let rtcOnly = false; try { rtcOnly = !!(d.webrtcOnly && d.webrtcOnly()); } catch { rtcOnly = false; }
  const [r, t] = await Promise.all([rtcOnly ? null : call(d.fetchSigned), call(d.fetchToken)]);
  const signedUrl = r && typeof r.signedUrl === 'string' && r.signedUrl ? r.signedUrl : undefined;
  const conversationToken = t && typeof t.token === 'string' && t.token ? t.token : undefined;
  if (!signedUrl && !conversationToken) {
    s.activeUntil = 0; s.sessions = Math.max(0, s.sessions - 1);
    try { persist(d, s); } catch { /* keep going */ }
    const bad = [r, t].some(x => x && (x.status === 401 || x.status === 403));
    return out(bad ? 503 : 502, { error: bad ? 'bad_key' : 'upstream' });
  }
  log(d, { ev: 'session_start', seconds: len, canExtend: cfg.allowExtend && cfg.extendCapSec > len, webrtc: !!conversationToken, websocket: !!signedUrl, webrtcOnly: rtcOnly });
  return out(200, { signedUrl, conversationToken, maxSeconds: len, warnAfterSeconds: LIMITS.warnAfterSec, canExtend: cfg.allowExtend && cfg.extendCapSec > len, remainingToday: cfg.dailySessions - s.sessions });
}

function ping(d) {
  const g = gate(d); if (g) return g;
  const cfg = config(d), s = load(d);
  finLog(d, s, cfg);
  if (!(s.activeUntil > 0)) { try { persist(d, s); } catch { /* ignore */ } return out(200, { active: false }); }
  s.lastPing = d.now;
  settle(s, d.now); alertCheck(d, s, cfg);
  try { persist(d, s); } catch { return out(500, { error: 'state' }); }
  return out(200, { active: true, secondsLeft: Math.max(0, Math.ceil((s.activeUntil - d.now) / 1000)), elapsed: Math.round((d.now - s.startAt) / 1000), extended: s.extended, canExtend: cfg.allowExtend && !s.extended && cfg.extendCapSec * 1000 > s.activeUntil - s.startAt });
}

function endSession(d) {
  const g = gate(d); if (g) return g;
  const cfg = config(d), s = load(d);
  finLog(d, s, cfg);
  if (s.activeUntil > 0) {
    s.lastPing = d.now; settle(s, d.now);
    s.fin = { seconds: Math.round((s.accruedTo - s.startAt) / 1000), extended: s.extended, how: 'client_end' };
    s.activeUntil = 0; s.extended = false; finLog(d, s, cfg); alertCheck(d, s, cfg);
  }
  try { persist(d, s); } catch { return out(500, { error: 'state' }); }
  return out(200, { ok: true });
}

// One explicit extension (up to the 60 min ceiling, never beyond what the agent or the budgets allow).
function extend(d, body) {
  const g = gate(d); if (g) return g;
  const cfg = config(d), s = load(d);
  finLog(d, s, cfg);
  if (!cfg.allowExtend) return out(403, { error: 'extend_disabled' });
  if (!body || body.confirm !== true) return out(400, { error: 'confirm' });
  if (!(s.activeUntil > 0)) return out(409, { error: 'no_session' });
  if (s.extended) return out(409, { error: 'already_extended' });
  const maxEnd = Math.min(s.startAt + cfg.extendCapSec * 1000, d.now + Math.floor(Math.min(cfg.daySec - s.secToday, cfg.monthSec - s.secMonth)) * 1000);
  if (!(maxEnd > s.activeUntil)) return out(409, { error: maxEnd >= s.startAt + cfg.extendCapSec * 1000 ? 'agent_limit' : 'no_budget' });
  s.activeUntil = maxEnd; s.extended = true; s.lastPing = d.now;
  try { persist(d, s); } catch { return out(500, { error: 'state' }); }
  log(d, { ev: 'session_extend', totalSeconds: Math.round((maxEnd - s.startAt) / 1000) });
  return out(200, { ok: true, maxSeconds: Math.round((maxEnd - s.startAt) / 1000), secondsLeft: Math.ceil((maxEnd - d.now) / 1000) });
}

function status(d) {
  if (!viaGateway(d)) return out(401, { error: 'auth' });
  const cfg = config(d), s = load(d);
  let off = true;
  try { off = !!d.killed(); } catch { off = true; }
  return out(200, { enabled: !off, remainingToday: Math.max(0, cfg.dailySessions - s.sessions), active: s.activeUntil > 0, maxSeconds: cfg.baseSec, canExtend: cfg.allowExtend, usage: usage(s, cfg), alerts: alerts(s, cfg) });
}

module.exports = { AGENT_ID, LIMITS, viaGateway, originOk, createSession, ping, endSession, extend, status };
