// Demo data for the telephony admin screen (mock/demo hosts only). Fictional numbers and people.
import type { TelOverview, TelVoiceDiagList } from "@/lib/api";

const now = Date.now();
export const mockTelOverview: TelOverview = {
  voiceDiag: { enabled: true, sessions: 2 },
  enabled: false,
  provider: "mock",
  capabilities: { serverTransfer: false, outbound: true },
  limits: { maxConcurrent: 1, callsPerDay: 20, maxCallSec: 300, monthlyBudgetUsd: 20, dialsPerDay: 5, retentionDays: 30 },
  usage: { day: "", month: "", callsToday: 2, dialsToday: 0, costMonthUsd: 0.31 },
  settings: { ownerNumber: "+972500000001", mayaNumber: "+97230000002", forwardingNumbers: [], phoneAgentId: "", messageNotify: "urgent" },
  health: { readiness: { toolToken: true, webhookSecret: true, mayaNumber: true, phoneAgentId: true }, lastOk: { init: now - 3_600_000, tool: now - 3_590_000, post: now - 3_500_000 }, issues: [], alertsToday: 0 },
  contacts: [
    { number: "+972500000011", name: "אמא", kind: "vip" },
    { number: "+972500000012", name: "רואה חשבון", kind: "allowed" },
    { number: "+972500000099", name: "ספאם", kind: "blocked" },
  ],
  calls: [
    { id: "demo-1", from: "+972500000013", to: "+97230000002", kind: "unknown", name: "דני", reason: "הצעת עבודה", state: "awaiting_owner", startedAt: now - 20_000, durationSec: 0, costUsd: 0, summary: "", decision: { id: "demo-decision", expiresAt: now + 100_000 }, transferBlocked: "" },
    { id: "demo-2", from: "+972500000011", to: "+97230000002", kind: "vip", name: "אמא", reason: "שאלה קצרה", state: "ended", startedAt: now - 3_600_000, durationSec: 84, costUsd: 0.14, summary: "ביקשה שתחזור אליה אחרי העבודה.", decision: null, transferBlocked: "" },
  ],
  triage: { enabled: true },
  messages: [
    { id: "m-1", callId: "demo-2", at: now - 3_550_000, from: "+972500000011", name: "אמא", callback: "+972500000011", subject: "תחזור אליי", urgency: "normal", text: "אחרי העבודה", read: false, category: "personal", action: "callback", triage: { urgSource: "default", autoCategory: "personal", autoUrgency: "normal", autoAction: "callback", reasons: [] } },
    { id: "m-2", callId: "demo-3", at: now - 900_000, from: "+972500000014", name: "יובל", callback: "+972500000014", subject: "האתר של הלקוח נפל", urgency: "high", text: "הלקוחות לא יכולים להיכנס", read: false, category: "support", action: "callback", triage: { urgSource: "content", autoCategory: "support", autoUrgency: "high", autoAction: "callback", reasons: ["c:system_down"] } },
    { id: "m-3", callId: "demo-4", at: now - 7_200_000, from: "+972500000015", name: "", callback: "+972500000015", subject: "מבצע על חבילות סלולר", urgency: "normal", text: "", read: false, category: "spam", action: "info", triage: { urgSource: "default", autoCategory: "spam", autoUrgency: "normal", autoAction: "info", reasons: [] } },
  ],
};

/** Demo diagnostic reports (fictional call ids). */
export const mockVoiceDiag: TelVoiceDiagList = {
  enabled: true, retentionDays: 3, maxSessions: 30,
  sessions: [
    { at: now - 600_000, callId: "conv_demo0000000000000001", transport: "webrtc", verdict: "browser_playback", audio: "silent", mic: "heard", chunkMetric: "counted", outputs: 1, visible: true, env: "android-chrome", seconds: 41,
      events: [{ t: 0, ev: "start" }, { t: 1.2, ev: "webrtc_try" }, { t: 3.1, ev: "connected", d: "webrtc" }, { t: 3.4, ev: "chunks_arriving" }, { t: 6.5, ev: "audio_data_no_sound" }] },
    { at: now - 3_600_000, callId: "conv_demo0000000000000002", transport: "websocket", verdict: "ok", audio: "received", mic: "heard", chunkMetric: "counted", outputs: 2, visible: true, env: "android-chrome", seconds: 75,
      events: [{ t: 0, ev: "start" }, { t: 1, ev: "webrtc_try" }, { t: 4, ev: "webrtc_failed", d: "Error" }, { t: 4.1, ev: "websocket_try" }, { t: 5.5, ev: "connected", d: "websocket" }, { t: 6, ev: "audio_received" }] },
  ],
};

/** Demo approvals (mock mode only; decisions in the demo never leave the page). */
export const mockTelPending = {
  now: 0,
  verifications: [{ id: "v-demo-0001", callId: "CAdemo0001", from: "+972501234567", name: "", secondsLeft: 90 }],
  approvals: [{ id: "a-demo-0001", callId: "CAdemo0001", action: "send_external_message", label: "שליחת הודעה", params: { to: "דנה", channel: "sms", text: "אאחר ב-10 דקות" }, summary: "לשלוח הודעה לדנה", from: "+972501234567", secondsLeft: 100, bind: "a1b2c3d4e5f60718" }],
};
