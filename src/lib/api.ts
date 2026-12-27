// The ONLY module that talks to the backend.
// Request/response shapes are copied from legacy/public/index.html (the working reference client).
// No API keys or credentials here — the server holds them.
import type { VoiceReport } from "@/lib/voice-diagnostics";
import * as mock from "@/mocks/data";
import DEMO_VIDEO from "@/assets/demo-video.mp4";
import { mockPodcastScript } from "@/mocks/podcast";

/** Sample clip returned in mock mode so the player and the download button work. */
export const DEMO_VIDEO_URL = DEMO_VIDEO;

export const TIMEOUT_MS = 60_000;
/** Chat with agents that browse / use tools. */
export const AGENT_TIMEOUT_MS = 10 * 60_000;

export function isMockMode(): boolean {
  if (import.meta.env['VITE_USE_MOCKS'] === "true") return true;
  if (typeof window === "undefined") return true; // SSR: never call the VPS from the server render
  return window.location.hostname.includes("lovable");
}

export class ApiError extends Error {
  constructor(message: string, public status?: number, public apiCode?: string, public body?: Record<string, unknown>) {
    super(message);
  }
}

function hebrewError(status?: number, serverMsg?: string): string {
  if (status === undefined) return "אין חיבור לשרת. בדוק את החיבור ונסה שוב.";
  if (status === 408 || status === 504) return "השרת לא הגיב בזמן. נסה שוב.";
  if (status === 404) return "הפריט לא נמצא בשרת";
  if (status === 413) return "הקובץ גדול מדי";
  if (status === 429) return "יותר מדי בקשות. נסה שוב בעוד רגע.";
  if (status >= 500) return "שגיאת שרת. נסה שוב בעוד רגע.";
  return serverMsg ? `הבקשה נכשלה: ${serverMsg}` : "הבקשה נכשלה";
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const enc = encodeURIComponent;

/** fetch with 60s timeout, Hebrew errors, and retry (GET only, network/5xx). */
async function request(path: string, init: RequestInit = {}, opts: { retries?: number; signal?: AbortSignal; timeoutMs?: number } = {}): Promise<Response> {
  const method = (init.method ?? "GET").toUpperCase();
  const retries = opts.retries ?? (method === "GET" ? 2 : 0);
  for (let attempt = 0; ; attempt++) {
    const timeout = AbortSignal.timeout(opts.timeoutMs ?? TIMEOUT_MS);
    const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
    try {
      const res = await fetch(path, { ...init, signal });
      if (res.ok) return res;
      if (res.status >= 500 && attempt < retries) { await sleep(800 * (attempt + 1)); continue; }
      let msg: string | undefined;
      try { const t = await res.text(); try { msg = JSON.parse(t).error; } catch { msg = t.slice(0, 200); } } catch {}
      throw new ApiError(hebrewError(res.status, msg), res.status);
    } catch (e) {
      if (e instanceof ApiError) throw e;
      if (opts.signal?.aborted) throw new ApiError("הבקשה בוטלה", 0);
      if (timeout.aborted) throw new ApiError(hebrewError(408), 408);
      if (attempt < retries) { await sleep(800 * (attempt + 1)); continue; }
      throw new ApiError(hebrewError(undefined));
    }
  }
}

async function json<T>(path: string, init?: RequestInit, opts?: { retries?: number; signal?: AbortSignal; timeoutMs?: number }): Promise<T> {
  const res = await request(path, init, opts);
  return (await res.json()) as T;
}

/** For endpoints where legacy checks `result.success`. */
async function jsonOk<T extends { success?: boolean; error?: string }>(path: string, init?: RequestInit): Promise<T> {
  const r = await json<T>(path, init);
  if (!r.success) throw new ApiError(r.error ? `הבקשה נכשלה: ${r.error}` : "הבקשה נכשלה");
  return r;
}

const postJson = (body?: unknown): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});
const patchJson = (body: unknown): RequestInit => ({ method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const rawFile = (file: File, withName = true): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": file.type || "application/octet-stream", ...(withName ? { "X-File-Name": enc(file.name) } : {}) },
  body: file,
});
/** Same raw-body POST as rawFile(), via XHR so upload progress (0..1) can be reported. */
function uploadRaw<T>(path: string, file: File, onProgress?: (p: number) => void, signal?: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", path);
    xhr.timeout = TIMEOUT_MS;
    xhr.setRequestHeader("Content-Type", file.type || "application/octet-stream");
    xhr.setRequestHeader("X-File-Name", enc(file.name));
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress?.(e.loaded / e.total); };
    xhr.onload = () => {
      let r: Record<string, unknown> = {};
      try { r = JSON.parse(xhr.responseText); } catch {}
      if (xhr.status >= 200 && xhr.status < 300) resolve(r as T);
      else reject(new ApiError(hebrewError(xhr.status, typeof r["error"] === "string" ? r["error"] : undefined), xhr.status));
    };
    xhr.onerror = () => reject(new ApiError(hebrewError(undefined)));
    xhr.ontimeout = () => reject(new ApiError(hebrewError(408), 408));
    xhr.onabort = () => reject(new ApiError("הבקשה בוטלה", 0));
    signal?.addEventListener("abort", () => xhr.abort());
    xhr.send(file);
  });
}
async function mockUpload<T>(v: T, onProgress?: (p: number) => void, signal?: AbortSignal): Promise<T> {
  for (let i = 1; i <= 5; i++) {
    await sleep(120);
    if (signal?.aborted) throw new ApiError("הבקשה בוטלה", 0);
    onProgress?.(i / 5);
  }
  return v;
}
/** Legacy limits (legacy/public/index.html): 20 MB per file. */
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
export const CHAT_ACCEPT = ".pdf,.txt,.md,.csv,.json,.docx,.xlsx,.png,.jpg,.jpeg,.webp,.gif";
export const WORKSPACE_FILE_ACCEPT = ".pdf,.txt,.md,.csv,.json,.docx";
const mockFailedOnce = new Set<string>();
function mockAnswer(text: string) {
  const r = mock.mockReply(text);
  if (r.error && !mockFailedOnce.has(text)) { mockFailedOnce.add(text); throw new ApiError(r.error); }
  return r.error ? "עכשיו זה עבד (דמו)." : r.content;
}
const mockDelay = <T,>(v: T, ms = 400) => sleep(ms).then(() => v);

// ---------- Types (as used by legacy client) ----------
export interface ApiModel { id: string; name: string; icon?: string }
export interface ApiAttachment { id: string; name: string; size?: number; type?: string }
export interface ChatMessage { role: "user" | "assistant" | "system"; content: string; attachments?: unknown[]; createdAt?: number; model?: string }
type Items<T> = { items: T[] };
export type WorkspaceSection = "agents" | "tasks" | "prompts" | "files";

// ---------- Models ----------
export async function getModels(): Promise<{ models: ApiModel[]; defaultModel?: string }> {
  if (isMockMode()) return mockDelay({ models: mock.models.map((m) => ({ id: m.id, name: `${m.label} · ${m.provider}` })), defaultModel: mock.defaultModel }, 50);
  return json("/api/models", { cache: "no-store" });
}

/** Token usage + cost reported by OpenRouter at the end of a streamed answer. */
export interface ChatUsage { tokensIn: number; tokensOut: number; cost: number | null }

// ---------- Global chat: POST /api/chat (SSE stream, OpenAI-style deltas) ----------
export async function streamChat(
  body: { messages: ChatMessage[]; model: string; workspaceId?: string | null; chatId?: string | null; attachmentIds?: string[] },
  onDelta: (fullText: string) => void,
  signal?: AbortSignal,
  onUsage?: (u: ChatUsage) => void,
): Promise<string> {
  if (isMockMode()) {
    const last = body.messages.at(-1)?.content ?? "";
    await sleep(700);
    if (signal?.aborted) throw new ApiError("הבקשה בוטלה", 0);
    const content = mockAnswer(last);
    let acc = "";
    for (const word of content.split(/(\s+)/)) {
      if (signal?.aborted) throw new ApiError("הבקשה בוטלה", 0);
      acc += word; onDelta(acc); await sleep(15);
    }
    onUsage?.({ tokensIn: 812, tokensOut: 146, cost: 0.00042 });
    return acc;
  }
  // Agents (Hermes / OpenClaw) can browse and run tools for minutes — allow 10 minutes.
  const res = await request("/api/chat", postJson(body), { retries: 0, timeoutMs: AGENT_TIMEOUT_MS, ...(signal ? { signal } : {}) });
  if (!res.body) throw new ApiError("הדפדפן לא תומך בהזרמת תשובות");
  const reader = res.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "", answer = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      for (const line of lines) {
        const t = line.trim();
        if (!t.startsWith("data:")) continue;
        const payload = t.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        try {
          const j = JSON.parse(payload);
          const delta = j?.choices?.[0]?.delta?.content;
          if (delta) { answer += delta; onDelta(answer); }
          // OpenRouter sends usage (tokens + cost in USD) in the last chunk when usage.include is on
          if (j?.usage && onUsage) {
            const u = j.usage;
            onUsage({
              tokensIn: Number(u.prompt_tokens) || 0,
              tokensOut: Number(u.completion_tokens) || 0,
              cost: typeof u.cost === "number" ? u.cost : (u.cost != null && !isNaN(Number(u.cost)) ? Number(u.cost) : null),
            });
          }
        } catch { /* incomplete chunk */ }
      }
    }
  } catch (e) {
    if (signal?.aborted) throw new ApiError("הבקשה בוטלה", 0);
    if (e instanceof DOMException && e.name === "TimeoutError") throw new ApiError(hebrewError(408), 408);
    throw new ApiError("החיבור לשרת נקטע באמצע התשובה. נסה שוב.");
  }
  if (!answer.trim()) throw new ApiError("לא התקבלה תשובה מהשרת");
  return answer;
}

// ---------- Chat attachments: POST /api/chat/attachments (raw body) ----------
export async function uploadChatAttachment(file: File, onProgress?: (p: number) => void, signal?: AbortSignal): Promise<ApiAttachment> {
  if (isMockMode()) return mockUpload({ id: crypto.randomUUID(), name: file.name, size: file.size, type: file.type }, onProgress, signal);
  const r = await uploadRaw<{ success?: boolean; attachment?: ApiAttachment; error?: string }>("/api/chat/attachments", file, onProgress, signal);
  if (!r.success || !r.attachment?.id) throw new ApiError(`העלאת ${file.name} נכשלה${r.error ? `: ${r.error}` : ""}`);
  return r.attachment;
}

export async function attachWorkspaceFile(workspaceId: string, fileId: string): Promise<ApiAttachment> {
  if (isMockMode()) return mockDelay({ id: fileId, name: "file" });
  const r = await json<{ success?: boolean; attachment?: ApiAttachment; error?: string }>(`/api/workspaces/${enc(workspaceId)}/files/${enc(fileId)}/attach/chat`, { method: "POST" });
  if (!r.success || !r.attachment?.id) throw new ApiError("צירוף הקובץ נכשל");
  return r.attachment;
}

// ---------- Workspaces ----------
export async function getWorkspaces<T = unknown>(): Promise<{ workspaces: T[] }> {
  if (isMockMode()) return mockDelay({ workspaces: mock.workspaces as T[] }, 50);
  return json("/api/workspaces", { cache: "no-store" });
}
export async function createWorkspace<T = unknown>(name: string): Promise<T> {
  if (isMockMode()) return mockDelay({ id: crypto.randomUUID(), name } as T);
  return json("/api/workspaces", postJson({ name: name.trim() }));
}
export async function reorderWorkspaces(ids: string[]): Promise<void> {
  if (isMockMode()) return mockDelay(undefined);
  await request("/api/workspaces/reorder", postJson({ ids }));
}
export async function deleteWorkspace(id: string): Promise<void> {
  if (isMockMode()) return mockDelay(undefined);
  await request(`/api/workspaces/${enc(id)}`, { method: "DELETE" });
}
export async function getPromptLibrary<T = unknown>(): Promise<T> {
  if (isMockMode()) return mockDelay({ workspaces: mock.workspaces } as T, 50);
  return json("/api/prompts");
}

export async function listSection<T = unknown>(workspaceId: string, section: WorkspaceSection): Promise<Items<T>> {
  if (isMockMode()) {
    const ws = mock.findWorkspace(workspaceId);
    return mockDelay({ items: ((ws?.[section] ?? []) as unknown) as T[] }, 50);
  }
  return json(`/api/workspaces/${enc(workspaceId)}/${section}`, { cache: "no-store" });
}
export async function createSectionItem(workspaceId: string, section: Exclude<WorkspaceSection, "files">, payload: Record<string, unknown>) {
  if (isMockMode()) return mockDelay({ success: true });
  return jsonOk<{ success?: boolean; error?: string }>(`/api/workspaces/${enc(workspaceId)}/${section}`, postJson(payload));
}
export async function uploadWorkspaceFile(workspaceId: string, file: File, onProgress?: (p: number) => void) {
  if (isMockMode()) return mockUpload({ success: true }, onProgress);
  const r = await uploadRaw<{ success?: boolean; error?: string }>(`/api/workspaces/${enc(workspaceId)}/files/upload`, file, onProgress);
  if (!r.success) throw new ApiError(`העלאת הקובץ נכשלה: ${r.error || "Unknown error"}`);
  return r;
}
export async function getResults<T = unknown>(workspaceId: string): Promise<{ results: T[] }> {
  if (isMockMode()) return mockDelay({ results: (mock.findWorkspace(workspaceId)?.results ?? []) as T[] }, 50);
  return json(`/api/workspaces/${enc(workspaceId)}/results`, { cache: "no-store" });
}

// ---------- Tasks ----------
export async function setTaskEnabled(workspaceId: string, taskId: string, enabled: boolean) {
  if (isMockMode()) return mockDelay({ success: true });
  return jsonOk<{ success?: boolean; error?: string }>(`/api/workspaces/${enc(workspaceId)}/tasks/${enc(taskId)}`, patchJson({ scheduleEnabled: enabled }));
}
export async function deleteTask(workspaceId: string, taskId: string) {
  if (isMockMode()) return mockDelay({ success: true });
  return jsonOk<{ success?: boolean; error?: string }>(`/api/workspaces/${enc(workspaceId)}/tasks/${enc(taskId)}`, { method: "DELETE" });
}

// ---------- Workspace chats ----------
export async function listWorkspaceChats<T = unknown>(workspaceId: string): Promise<{ chats: T[] }> {
  if (isMockMode()) return mockDelay({ chats: mock.workspaceChats.filter((c) => c.workspaceId === workspaceId) as T[] }, 50);
  return json(`/api/workspaces/${enc(workspaceId)}/chats`, { cache: "no-store" });
}
export async function createWorkspaceChat<T = unknown>(workspaceId: string): Promise<T> {
  if (isMockMode()) return mockDelay({ id: crypto.randomUUID(), title: "שיחה חדשה", messages: [] } as T);
  return json(`/api/workspaces/${enc(workspaceId)}/chats`, postJson());
}
const chatPath = (w: string, c: string) => `/api/workspaces/${enc(w)}/chats/${enc(c)}`;
export async function workspaceReply(workspaceId: string, chatId: string, body: { content: string; model: string; attachmentIds: string[] }, signal?: AbortSignal): Promise<string> {
  if (isMockMode()) {
    await sleep(700);
    return mockAnswer(body.content);
  }
  const r = await json<{ answer?: string }>(`${chatPath(workspaceId, chatId)}/reply`, postJson({ ...body, content: body.content || "נתח את הקבצים המצורפים." }), { retries: 0, timeoutMs: AGENT_TIMEOUT_MS, ...(signal ? { signal } : {}) });
  return r.answer || "";
}
export async function editWorkspaceMessage(workspaceId: string, chatId: string, index: number, content: string): Promise<void> {
  if (isMockMode()) return mockDelay(undefined);
  await request(`${chatPath(workspaceId, chatId)}/messages/${enc(String(index))}/edit`, postJson({ content }));
}
export async function regenerateWorkspaceReply(workspaceId: string, chatId: string, model: string, assistantIndex: number): Promise<string> {
  if (isMockMode()) return mockDelay("תשובה חלופית (דמו).", 700);
  const r = await json<{ answer?: string }>(`${chatPath(workspaceId, chatId)}/regenerate`, postJson({ model, assistantIndex }), { retries: 0 });
  return r.answer || "";
}

// ---------- Agents ----------
const agentPath = (w: string, a: string) => `/api/workspaces/${enc(w)}/agents/${enc(a)}`;
export type AgentPatch = { instructions?: string; connections?: unknown[]; contentQueue?: unknown[]; schedule?: unknown; tools?: unknown[]; model?: string };
export async function updateAgent<T = unknown>(workspaceId: string, agentId: string, patch: AgentPatch): Promise<{ success?: boolean; agent?: T }> {
  if (isMockMode()) return mockDelay({ success: true });
  return jsonOk(agentPath(workspaceId, agentId), patchJson(patch));
}
export async function runAgent<T = unknown>(workspaceId: string, agentId: string, opts?: { retryPostId?: string; statusCheckPostId?: string }): Promise<T> {
  if (isMockMode()) return mockDelay({ success: true } as T, 800);
  const headers: Record<string, string> = {};
  if (opts?.retryPostId) headers["X-Retry-Post-Id"] = String(opts.retryPostId);
  if (opts?.statusCheckPostId) headers["X-Status-Check-Post-Id"] = String(opts.statusCheckPostId);
  return json(`${agentPath(workspaceId, agentId)}/run`, { method: "POST", headers }, { retries: 0 });
}
export async function discoveredGroupAction(workspaceId: string, agentId: string, groupId: string, action: "approve" | "reject" | "create-post") {
  if (isMockMode()) return mockDelay({ success: true });
  return jsonOk<{ success?: boolean; error?: string }>(`${agentPath(workspaceId, agentId)}/discovered-groups/${enc(groupId)}/${action}`, { method: "POST" });
}
export async function uploadPostImage(file: File): Promise<{ filename: string; path: string; type: string; size: number }> {
  if (isMockMode()) return mockDelay({ filename: file.name, path: URL.createObjectURL(file), type: file.type, size: file.size });
  return jsonOk("/api/uploads/image", rawFile(file, false)) as never;
}

// ---------- Built-in agents (legacy openHermesAgent / openOpenClawAgent) ----------
// Legacy: an agent is "available" when its model id is in GET /api/models.
export const HERMES_MODEL = "hermes-agent";
export const OPENCLAW_MODEL = "openclaw:openrouter/moonshotai/kimi-k2.6";
export async function getAgents(): Promise<mock.Agent[]> {
  if (isMockMode()) return mockDelay(mock.agents, 50);
  let ids: string[] = [];
  try { ids = (await getModels()).models.map((m) => m.id); } catch { ids = []; }
  return [
    { id: "hermes", name: "Hermes Agent", short: "Hermes", defaultModel: HERMES_MODEL, status: ids.includes(HERMES_MODEL) ? "online" : "offline" },
    { id: "openclaw", name: "OpenClaw Agent", short: "OpenClaw", defaultModel: OPENCLAW_MODEL, status: ids.includes(OPENCLAW_MODEL) ? "online" : "offline" },
  ];
}

// ---------- Normalized workspace data (server shape -> UI shape) ----------
type Raw = Partial<Record<"action"|"active"|"activity"|"agentName"|"agents"|"answer"|"connections"|"content"|"contentQueue"|"createdAt"|"days"|"decisions"|"description"|"discoveredGroups"|"enabled"|"facts"|"files"|"frequency"|"id"|"instructions"|"labels"|"lastRunAt"|"lastRunStatus"|"memory"|"message"|"messages"|"model"|"name"|"nextRunAt"|"output"|"prompts"|"publicId"|"results"|"role"|"schedule"|"scheduleEnabled"|"scheduledAt"|"score"|"size"|"status"|"summary"|"tasks"|"text"|"time"|"timezone"|"timing"|"title"|"todos"|"tools"|"type"|"updatedAt"|"url"|"workspaceId", unknown>> & Record<string, unknown>;
const arr = (v: unknown): Raw[] => (Array.isArray(v) ? (v as Raw[]) : []);
const str = (v: unknown, d = "") => (v === undefined || v === null ? d : String(v));
const fmtDate = (v: unknown) => {
  if (!v) return "";
  const d = new Date(typeof v === "number" ? v : String(v));
  return isNaN(d.getTime()) ? String(v) : d.toLocaleString("he-IL", { dateStyle: "short", timeStyle: "short" });
};
const fmtSize = (n: unknown) => (typeof n === "number" ? `${Math.max(1, Math.ceil(n / 1024))}KB` : str(n));
const fileKind = (name: string, type: string): mock.WorkspaceFile["kind"] =>
  type.startsWith("image/") ? "image" : /\.sql$/i.test(name) ? "sql" : /\.pdf$/i.test(name) || type === "application/pdf" ? "pdf" : "doc";

// Legacy tool list (index.html availableTools) and schedule days ("sun".."sat").
export const LEGACY_TOOLS = [
  ["web_search", "Web Search"], ["browser", "Browser"], ["http", "HTTP / API"],
  ["files", "Files"], ["terminal", "Code / Terminal"], ["vision", "Vision"],
] as const;
const DAY_CODES = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const FREQ_DAYS: Record<string, number[]> = { daily: [0, 1, 2, 3, 4, 5, 6], weekdays: [0, 1, 2, 3, 4], weekends: [5, 6] };

function normSchedule(s: unknown): mock.WorkspaceAgent["schedule"] {
  const r = (s ?? {}) as Raw;
  const frequency = str(r.frequency, "daily");
  const days = frequency === "custom"
    ? arr(r.days).map((d) => DAY_CODES.indexOf(String(d))).filter((i) => i >= 0)
    : FREQ_DAYS[frequency] ?? [0, 1, 2, 3, 4, 5, 6];
  return { enabled: !!r.enabled, time: str(r.time, "19:30"), days, frequency, timezone: str(r.timezone, "Asia/Jerusalem") };
}
/** UI schedule -> legacy { enabled, frequency, days, time, timezone } */
export function toLegacySchedule(s: mock.WorkspaceAgent["schedule"], original?: mock.WorkspaceAgent["schedule"]) {
  const sorted = [...s.days].sort().join();
  const sameAsOriginal = original && [...original.days].sort().join() === sorted;
  let frequency = sameAsOriginal && original.frequency ? original.frequency : "custom";
  if (frequency === "custom") {
    const match = Object.entries(FREQ_DAYS).find(([, d]) => d.join() === sorted);
    if (match) frequency = match[0];
  }
  return {
    enabled: s.enabled,
    frequency,
    days: frequency === "custom" ? [...s.days].sort().map((i) => DAY_CODES[i]) : [],
    time: s.time,
    timezone: "Asia/Jerusalem",
  };
}

export function normPost(p: Raw): mock.ContentPost {
  const timing = str(p.timing, "immediate");
  return {
    id: str(p.id), publicId: str(p.publicId), text: str(p.text), labels: arr(p.labels).map(String),
    status: (["draft", "scheduled", "published"].includes(str(p.status)) ? p.status : "draft") as mock.ContentPost["status"],
    timing: timing === "scheduled" ? "scheduled" : "immediate",
    ...(p.scheduledAt ? { scheduledAt: str(p.scheduledAt) } : {}),
    raw: p,
  };
}

function normAgent(a: Raw): mock.WorkspaceAgent {
  const tools = arr(a.tools).map(String);
  return {
    id: str(a.id), name: str(a.name, "Agent"), description: str(a.description), model: str(a.model),
    instructions: str(a.instructions),
    connections: arr(a.connections).map((c) => ({ ...c, id: str(c.id), name: str(c.name || c.type), type: str(c.type, "custom"), status: str(c.status, "not_connected") })),
    contentQueue: arr(a.contentQueue).map(normPost),
    schedule: normSchedule(a.schedule),
    tools: LEGACY_TOOLS.map(([id, name]) => ({ id, name, enabled: tools.includes(id) })),
    discoveredGroups: arr(a.discoveredGroups).map((g) => ({
      id: str(g.id), name: str(g.name || g.url), members: str(g.score ?? ""),
      status: (["approved", "rejected"].includes(str(g.status)) ? g.status : "pending") as mock.DiscoveredGroup["status"],
    })),
    lastRun: fmtDate(a.lastRunAt) || str(a.lastRunStatus, "—"),
  };
}

function normWorkspace(w: Raw): mock.Workspace {
  const mem = (w.memory ?? {}) as Raw;
  return {
    id: str(w.id), name: str(w.name), subtitle: "", instructions: "", defaultAgent: "hermes",
    files: arr(w.files).map((f) => ({ id: str(f.id), name: str(f.name), size: fmtSize(f.size), kind: fileKind(str(f.name), str(f.type)) })),
    agents: arr(w.agents).map(normAgent),
    tasks: arr(w.tasks).map((t) => {
      const s = t.schedule as Raw | string | undefined;
      return {
        id: str(t.id), name: str(t.name), instructions: str(t.instructions),
        schedule: typeof s === "object" && s ? [str(s.frequency), str(s.time)].filter(Boolean).join(" ") : str(s),
        nextRunAt: fmtDate(t.nextRunAt), enabled: !!(t.scheduleEnabled ?? t.active),
      };
    }),
    prompts: arr(w.prompts).map((p) => ({ id: str(p.id), title: str(p.title || p.name), body: str(p.content || p.text) })),
    results: arr(w.results).map((r) => ({ id: str(r.id), title: str(r.agentName || r.title || r.type), summary: str(r.output || r.answer || r.status), at: fmtDate(r.createdAt) })),
    activity: arr(w.activity).map((a, i) => ({ id: str(a.id, String(i)), text: str(a.text || a.message || a.action), at: fmtDate(a.createdAt) })),
    memory: [str(mem.summary), ...arr(mem.facts), ...arr(mem.decisions), ...arr(mem.todos)].map(String).filter(Boolean),
  };
}

export async function getWorkspaceList(): Promise<mock.Workspace[]> {
  if (isMockMode()) return mockDelay(mock.workspaces, 50);
  const r = await getWorkspaces<Raw>();
  return (r.workspaces ?? []).map(normWorkspace);
}
export async function getWorkspace(id: string): Promise<mock.Workspace | undefined> {
  if (isMockMode()) return mockDelay(mock.findWorkspace(id), 50);
  const r = await getWorkspaces<Raw>();
  const raw = (r.workspaces ?? []).find((w) => String(w.id) === id);
  if (!raw) return undefined;
  // legacy overview also refreshes tasks from GET /api/workspaces/:id/tasks
  try { const t = await listSection<Raw>(id, "tasks"); if (Array.isArray(t.items)) raw.tasks = t.items; } catch { /* keep embedded */ }
  return normWorkspace(raw);
}
export async function getWorkspaceChatList(workspaceId: string): Promise<mock.Chat[]> {
  if (isMockMode()) return mockDelay(mock.workspaceChats.filter((c) => c.workspaceId === workspaceId), 50);
  const r = await listWorkspaceChats<Raw>(workspaceId);
  return (r.chats ?? []).map((c) => ({
    id: str(c.id), title: str(c.title, "שיחה חדשה"), workspaceId, model: "", meta: fmtDate(c.updatedAt || c.createdAt),
    messages: arr(c.messages).map((m) => ({ role: m.role === "user" ? "user" : "assistant", content: str(m.content), ...(m.model ? { model: str(m.model) } : {}) })),
    createdAt: Number(c.createdAt) || 0,
  }));
}

// ---------- Settings (legacy: default model comes from GET /api/models) ----------
export interface SettingsData { defaultModel: string; browserHealth: { ok: boolean; version: string } | null; facebookSession: typeof mock.settings.facebookSession | null }
export async function getSettings(): Promise<SettingsData> {
  if (isMockMode()) return mockDelay({ defaultModel: mock.settings.defaultModel, browserHealth: mock.settings.browserHealth, facebookSession: mock.settings.facebookSession }, 50);
  const m = await getModels();
  // The legacy client never calls /api/facebook/browser-health or /session-check, so no status is shown in real mode.
  return { defaultModel: m.defaultModel ?? m.models[0]?.id ?? "", browserHealth: null, facebookSession: null };
}

/** Demo conversations shown only in mock mode (real mode uses localStorage "michael-ai-chats-v2" only). */
export async function getMockChats(): Promise<mock.Chat[]> {
  return isMockMode() ? mock.chats.filter((c) => !c.workspaceId) : [];
}
export function findMockChat(id: string): mock.Chat | undefined {
  return isMockMode() ? mock.findChat(id) : undefined;
}

// ---------- OpenRouter credits: GET /api/credits (server keeps the API key) ----------
export interface Credits {
  totalCredits: number | null;
  totalUsage: number | null;
  remaining: number | null;
  keyLimit: number | null;
  keyLimitRemaining: number | null;
  keyUsage: number | null;
  updatedAt: string;
}
export async function getCredits(): Promise<Credits> {
  if (isMockMode()) {
    return mockDelay({ totalCredits: 10, totalUsage: 1.67, remaining: 8.33, keyLimit: null, keyLimitRemaining: null, keyUsage: 0.48, updatedAt: new Date().toISOString() }, 50);
  }
  return json("/api/credits", { cache: "no-store" }, { retries: 0 });
}

// ---------- Video generation: /api/videos (server relays to OpenRouter /api/v1/videos) ----------
export interface VideoModel {
  id: string;
  name: string;
  description?: string;
  supported_resolutions?: string[];
  supported_aspect_ratios?: string[];
  supported_durations?: number[];
  supported_frame_images?: string[];
  generate_audio?: boolean | null;
  upscale_factor?: unknown;
  creativity?: unknown;
  pricing_skus?: Record<string, string>;
}
export type VideoStatus = "pending" | "in_progress" | "completed" | "failed" | "cancelled" | "expired";
export interface VideoJob {
  id: string;
  status: VideoStatus;
  urls?: string[];
  /** some responses return a single url instead of the urls array */
  url?: string;
  expires_at?: number;
  usage?: { cost?: number | null };
  error?: string;
}
/** first url of a job, whether the server returned urls[] or a single url */
export function videoJobUrl(j: VideoJob): string | undefined {
  return j.urls?.[0] ?? j.url ?? undefined;
}

/** fetch for video endpoints — surfaces OpenRouter's own error message ({error:{message}}). */
async function videoJson<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (e) {
    if (e instanceof DOMException && e.name === "TimeoutError") throw new ApiError(hebrewError(408), 408);
    throw new ApiError(hebrewError(undefined));
  }
  const text = await res.text();
  let j: unknown = null;
  try { j = JSON.parse(text); } catch { /* not json */ }
  if (!res.ok) {
    const err = (j as { error?: unknown } | null)?.error;
    const msg = typeof err === "string" ? err : (err as { message?: string } | undefined)?.message;
    throw new ApiError(msg ? `הבקשה נכשלה: ${msg}` : hebrewError(res.status), res.status);
  }
  return j as T;
}

const MOCK_VIDEO_MODELS: VideoModel[] = [
  { id: "x-ai/grok-imagine-video-1.5-lite", name: "Grok Imagine Video 1.5 Lite", supported_resolutions: ["480p", "720p"], supported_aspect_ratios: ["16:9", "9:16", "1:1"], supported_durations: [5, 8], supported_frame_images: ["first_frame"], generate_audio: true, pricing_skus: { cents_per_video_output_second_480p: "2", cents_per_video_output_second_720p: "3" } },
  { id: "google/veo-3.1-lite", name: "Google Veo 3.1 Lite", supported_resolutions: ["720p", "1080p"], supported_aspect_ratios: ["16:9", "9:16"], supported_durations: [4, 6, 8], supported_frame_images: ["first_frame", "last_frame"], generate_audio: true, pricing_skus: { cents_per_video_output_second_720p: "5", cents_per_video_output_second_1080p: "8" } },
];
const mockJobs = new Map<string, number>();

export async function getVideoModels(): Promise<VideoModel[]> {
  if (isMockMode()) return mockDelay(MOCK_VIDEO_MODELS, 100);
  const r = await videoJson<{ data?: VideoModel[] } | VideoModel[]>("/api/videos/models", { cache: "no-store" });
  const list = Array.isArray(r) ? r : (r.data ?? []);
  // video *generation* only — upscalers have upscale_factor / creativity
  return list.filter((m) => m && typeof m.id === "string" && m.upscale_factor == null && m.creativity == null);
}

export async function createVideo(body: {
  model: string; prompt?: string; duration?: number; aspect_ratio?: string; resolution?: string; generate_audio?: boolean;
  frame_images?: { type: "image_url"; image_url: { url: string }; frame_type: "first_frame" | "last_frame" }[];
  input_references?: { type: "image_url"; image_url: { url: string } }[];
}): Promise<VideoJob> {
  if (isMockMode()) {
    const id = `gen-vid-${Date.now()}-${"x".repeat(20)}`;
    mockJobs.set(id, Date.now());
    return mockDelay({ id, status: "pending" as const }, 400);
  }
  return videoJson<VideoJob>("/api/videos", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
}

export async function getVideo(id: string): Promise<VideoJob> {
  if (isMockMode()) {
    const started = mockJobs.get(id) ?? 0;
    const done = Date.now() - started > 8000;
    return mockDelay(
      done
        ? { id, status: "completed" as const, urls: [DEMO_VIDEO_URL], url: DEMO_VIDEO_URL, usage: { cost: 0.16 } }
        : { id, status: "in_progress" as const },
      100,
    );
  }
  return videoJson<VideoJob>(`/api/videos/${enc(id)}`, { cache: "no-store" });
}

/** USD per second for a model at a resolution ("cents_*" skus are cents, "duration_seconds*" skus are USD). null when unknown (e.g. per-token models). */
export function videoPricePerSecond(m: VideoModel, resolution?: string, audio?: boolean): number | null {
  const entries = Object.entries(m.pricing_skus ?? {})
    .filter(([k]) => k.includes("second"))
    // keys starting with "cents" are in cents; the other per-second keys are already USD
    .map(([k, v]) => [k.toLowerCase(), k.toLowerCase().startsWith("cents") ? Number(v) / 100 : Number(v)] as const)
    .filter(([, v]) => Number.isFinite(v));
  if (!entries.length) return null;
  const res = resolution?.toLowerCase();
  let pool = res ? entries.filter(([k]) => k.endsWith(`_${res}`) || k.includes(`_${res}_`)) : [];
  if (!pool.length) pool = entries;
  const withAudio = pool.filter(([k]) => k.includes("audio"));
  const noAudio = pool.filter(([k]) => !k.includes("audio"));
  if (audio && withAudio.length) pool = withAudio;
  else if (!audio && noAudio.length) pool = noAudio;
  return Math.min(...pool.map(([, v]) => v));
}

// ---------- Image generation: POST /api/images (server calls OpenRouter with modalities image+text) ----------
export interface ImageResult { images: string[]; text: string; cost: number | null }
export async function generateImage(body: { model: string; prompt: string; aspect_ratio?: string }, signal?: AbortSignal): Promise<ImageResult> {
  if (isMockMode()) {
    await sleep(1200);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><rect width="100%" height="100%" fill="#f59e0b"/><text x="50%" y="50%" font-size="28" text-anchor="middle" fill="#fff">דמו: ${body.prompt.slice(0, 20).replace(/[<&>]/g, "")}</text></svg>`;
    return { images: [`data:image/svg+xml;utf8,${encodeURIComponent(svg)}`], text: "", cost: 0.039 };
  }
  let res: Response;
  try {
    const timeout = AbortSignal.timeout(3 * 60_000);
    res = await fetch("/api/images", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
  } catch (e) {
    if (signal?.aborted) throw new ApiError("הבקשה בוטלה", 0);
    if (e instanceof DOMException && e.name === "TimeoutError") throw new ApiError(hebrewError(408), 408);
    throw new ApiError(hebrewError(undefined));
  }
  const text = await res.text();
  let j: unknown = null;
  try { j = JSON.parse(text); } catch { /* not json */ }
  if (!res.ok) {
    const err = (j as { error?: unknown } | null)?.error;
    const msg = typeof err === "string" ? err : (err as { message?: string } | undefined)?.message;
    throw new ApiError(msg ? `יצירת התמונה נכשלה: ${msg}` : hebrewError(res.status), res.status);
  }
  const r = (j ?? {}) as Partial<ImageResult>;
  return { images: Array.isArray(r.images) ? r.images : [], text: typeof r.text === "string" ? r.text : "", cost: typeof r.cost === "number" ? r.cost : null };
}

// ---------- Push notifications (work even when the app is closed) ----------
function urlBase64ToUint8Array(base64: string): Uint8Array {
  const pad = "=".repeat((4 - (base64.length % 4)) % 4);
  const b64 = (base64 + pad).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(b64);
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
export function pushSupported(): boolean {
  return typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}
/** Ask permission, subscribe this device and register it on the server. */
export async function enablePush(): Promise<void> {
  if (!pushSupported()) throw new ApiError("הדפדפן לא תומך בהתראות. באייפון: קודם להתקין את האפליקציה למסך הבית.");
  const perm = await Notification.requestPermission();
  if (perm !== "granted") throw new ApiError("לא ניתנה הרשאה להתראות. אפשר לאשר בהגדרות האתר בדפדפן.");
  if (isMockMode()) return;
  const reg = await navigator.serviceWorker.register("/sw.js");
  await navigator.serviceWorker.ready;
  const { publicKey } = await json<{ publicKey: string }>("/api/push/key", { cache: "no-store" });
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(publicKey) as BufferSource }));
  await request("/api/push/subscribe", postJson({ subscription: sub.toJSON() }));
}
export async function disablePush(): Promise<void> {
  if (!pushSupported()) return;
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  if (!isMockMode()) await request("/api/push/unsubscribe", postJson({ endpoint: sub.endpoint })).catch(() => {});
  await sub.unsubscribe();
}
export async function isPushEnabled(): Promise<boolean> {
  if (!pushSupported() || Notification.permission !== "granted") return false;
  const reg = await navigator.serviceWorker.getRegistration();
  return !!(await reg?.pushManager.getSubscription());
}
export async function sendTestPush(): Promise<void> {
  if (isMockMode()) { new Notification("🔔 Michael AI", { body: "ההתראות עובדות! (דמו)" }); return; }
  await request("/api/push/test", postJson({}));
}

// ---------- Open tasks (Hermes task table): GET /api/tasks/open ----------
export interface OpenTask { id: string; task: string; due: string; priority: string }
/** Open tasks from the server task table (read-only; done/snooze happen on /tasks/snooze). */
export async function getOpenTasks(): Promise<OpenTask[]> {
  if (isMockMode()) return mockDelay([{ id: "t5", task: "בדיקת כפתורים", due: "2026-11-30 11:13", priority: "רגילה" }], 50);
  const r = await json<{ tasks?: OpenTask[] }>("/api/tasks/open", { cache: "no-store" }, { retries: 0 });
  return r.tasks ?? [];
}

// ---------- Notification center: GET /api/notifications ----------
export type NotificationSource = "hermes" | "openclaw" | "video" | "system";
export interface AppNotification { id: string; title: string; body: string; url: string; source: NotificationSource; at: number; read: boolean }
export async function getNotifications(): Promise<{ items: AppNotification[]; unread: number }> {
  if (isMockMode()) {
    const now = Date.now();
    const items: AppNotification[] = [
      { id: "1", title: "⏰ Hermes", body: "לשים את מברשת השיניים לטעינה", url: "/agent/hermes", source: "hermes", at: now - 5 * 60_000, read: false },
      { id: "2", title: "🎬 הסרטון מוכן", body: "חתול כתום על אדן חלון", url: "/video", source: "video", at: now - 3 * 3600_000, read: true },
    ];
    return mockDelay({ items, unread: items.filter((n) => !n.read).length }, 50);
  }
  return json("/api/notifications", { cache: "no-store" }, { retries: 0 });
}
export async function markNotificationsRead(id?: string): Promise<void> {
  if (isMockMode()) return;
  await request("/api/notifications/read", postJson(id ? { id } : {}));
}
/** Bulk edit: mark several notifications read/unread, or delete them. */
export async function updateNotifications(ids: string[], action: "read" | "unread" | "delete"): Promise<void> {
  if (isMockMode()) return;
  await request("/api/notifications/update", postJson({ ids, action }));
}
/** Edit title/body of an existing notification. */
export async function editNotification(id: string, patch: { title: string; body: string }): Promise<void> {
  if (isMockMode()) return;
  await request("/api/notifications/edit", postJson({ id, ...patch }));
}
/** Add a manual note/notification to the center. */
export async function addNotification(n: { title: string; body: string }): Promise<AppNotification> {
  if (isMockMode()) return { id: String(Date.now()), title: n.title, body: n.body, url: "/notifications", source: "system", at: Date.now(), read: true };
  const r = await json<{ item: AppNotification }>("/api/notifications/add", postJson(n));
  return r.item;
}
export async function clearNotifications(): Promise<void> {
  if (isMockMode()) return;
  await request("/api/notifications/clear", postJson({}));
}

// ---------- Manager: Hermes scheduled jobs (via /api/manager/*) ----------
export interface ManagerJob {
  id: string; name: string; prompt: string; schedule: string; enabled: boolean; state: string;
  nextRunAt: string | null; lastRunAt: string | null; lastStatus: string | null; lastError: string | null;
}
const initialMockManagerJobs = (): ManagerJob[] => [
  { id: "bce6f3de79db", name: "חדשות נדל״ן בפתח תקווה", prompt: "חפש חדשות נדל״ן…", schedule: "0 8 * * *", enabled: true, state: "scheduled", nextRunAt: new Date(Date.now() + 20 * 3600_000).toISOString(), lastRunAt: new Date(Date.now() - 4 * 3600_000).toISOString(), lastStatus: "ok", lastError: null },
];
let mockManagerJobs: ManagerJob[] | null = null;
export async function getManagerJobs(): Promise<{ jobs: ManagerJob[] }> {
  if (isMockMode()) {
    mockManagerJobs ??= initialMockManagerJobs();
    return mockDelay({ jobs: [...mockManagerJobs] }, 50);
  }
  return json("/api/manager/jobs", { cache: "no-store" }, { retries: 0 });
}
/** Delivery of one-time reminders. "accepted" = a push service took the message; nothing here says that a device showed it. */
export interface ReminderDelivery { jobId: string; text: string; dueAt: string; state: "waiting" | "accepted" | "failed"; reason: string; acceptedAt: string | null; devicesAccepted: number; devices: number; retrying: boolean }
/** null = this server does not report delivery (older version). */
export async function getReminderDeliveries(): Promise<ReminderDelivery[] | null> {
  if (isMockMode()) return null;
  try { return (await json<{ deliveries: ReminderDelivery[] | null }>("/api/manager/deliveries", { cache: "no-store" }, { retries: 0 })).deliveries ?? null; }
  catch (e) { if (e instanceof ApiError && e.status === 404) return null; throw e; }
}
/** deliver: "local" = result goes to the in-app notifications, "telegram" = Telegram. */
export async function createManagerJob(b: { name: string; schedule: string; prompt: string; deliver?: string }): Promise<void> {
  if (isMockMode()) {
    mockManagerJobs ??= initialMockManagerJobs();
    const parsed = Date.parse(b.schedule);
    mockManagerJobs.unshift({ id: crypto.randomUUID(), name: b.name, prompt: b.prompt, schedule: b.schedule, enabled: true, state: "scheduled", nextRunAt: Number.isFinite(parsed) ? new Date(parsed).toISOString() : null, lastRunAt: null, lastStatus: null, lastError: null });
    await mockDelay(undefined, 100);
    return;
  }
  await request("/api/mgr-create", postJson(b));
}
export async function editManagerJob(id: string, b: { name?: string; schedule?: string; prompt?: string; deliver?: string }): Promise<void> {
  if (isMockMode()) return;
  await request("/api/mgr-edit", postJson({ id, ...b }));
}
export async function managerJobAction(id: string, action: "pause" | "resume" | "run" | "delete"): Promise<void> {
  if (isMockMode()) return;
  if (action === "delete") await request(`/api/manager/jobs/${enc(id)}`, { method: "DELETE" });
  else await request(`/api/manager/jobs/${enc(id)}/${action}`, postJson({}));
}
export async function getManagerRuns(id?: string): Promise<{ text: string }> {
  if (isMockMode()) return mockDelay({ text: "דמו: אין היסטוריית הרצות במצב Lovable" }, 50);
  return json(`/api/manager/runs${id ? `?id=${enc(id)}` : ""}`, { cache: "no-store" }, { retries: 0 });
}

// ---------- Chat sync between devices (via /api/sync/*) ----------
export interface SyncPullResult { chats: unknown[]; deleted: Record<string, number>; need: string[] }
/** Sends what this device has (id -> updatedAt) and its deletions; the server answers with newer chats, deletions, and which ids it needs from us. */
export async function syncPull(known: Record<string, number>, deleted: Record<string, number>): Promise<SyncPullResult> {
  return json("/api/sync/pull", postJson({ known, deleted }), { retries: 0 });
}
export async function syncPushChat(chat: { id: string; [key: string]: unknown }): Promise<void> {
  await request(`/api/sync/chats/${enc(chat.id)}`, { ...postJson(chat), method: "PUT" }, { retries: 0, timeoutMs: 120_000 });
}

// ---------- Prompt templates sync (via /api/sync/prompts) ----------
export interface SyncPromptsState { updatedAt: number; prompts: { id: string; name: string; text: string }[] | null }
export async function getSyncPrompts(): Promise<SyncPromptsState> {
  return json("/api/sync/prompts", { cache: "no-store" }, { retries: 0 });
}
/** Sends our list; the server answers with whichever version is newer. */
export async function putSyncPrompts(state: { updatedAt: number; prompts: { id: string; name: string; text: string }[] }): Promise<SyncPromptsState> {
  return json("/api/sync/prompts", { ...postJson(state), method: "PUT" }, { retries: 0 });
}

// ---------- Join several video clips into one movie (via /api/video-merge, ffmpeg on the server) ----------
export interface VideoMergeStatus { status: "working" | "done" | "failed"; step?: string; total?: number; size?: number; error?: string }
export async function startVideoMerge(ids: string[]): Promise<{ id: string }> {
  if (isMockMode()) throw new ApiError("חיבור סרטונים עובד רק באתר האמיתי");
  return json("/api/video-merge", postJson({ ids }), { retries: 0 });
}
export async function getVideoMerge(id: string): Promise<VideoMergeStatus> {
  return json(`/api/video-merge/${enc(id)}`, { cache: "no-store" }, { retries: 0 });
}
export const videoMergeFileUrl = (id: string) => `/api/video-merge/${enc(id)}/file`;

// ---------- Story → video agent ----------
/** Last frame of a finished clip as a JPEG data URL (server runs ffmpeg). Used to keep scenes visually continuous. */
export async function getVideoLastFrame(id: string): Promise<string> {
  if (isMockMode()) throw new ApiError("חילוץ פריים עובד רק באתר האמיתי");
  const r = await json<{ dataUrl: string }>("/api/story-lastframe", postJson({ id }), { retries: 0 });
  return r.dataUrl;
}

/** Splits a story into short, self-contained video prompts (one per scene). */
export async function planStoryScenes(story: string, count: number, seconds: number | null, opts?: { start?: boolean; end?: boolean; char?: boolean }, signal?: AbortSignal): Promise<string[]> {
  const sys =
    "You are a film director's assistant. Split the user's story into exactly " + count + " consecutive scenes for an AI video model" +
    (seconds ? ", each about " + seconds + " seconds long" : "") + ". " +
    "Write every scene prompt in English. Each prompt must be fully self-contained: repeat the main characters' look (for example 'orange tabby cat') and the setting, " +
    "describe one clear action and the camera, keep the same visual style in all scenes. No dialogue text, no on-screen text. " +
    (opts?.start ? "The first scene starts from a reference image the user provides, so describe motion that continues from it. " : "") +
    (opts?.char ? "The main character appears in a reference image attached to every scene, so always describe the same character with the same short description and do not invent a different look. " : "") +
    (opts?.end ? "The last scene ends on a reference image the user provides, so build toward a final moment that settles into it. " : "") +
    "Answer with ONLY a JSON array of " + count + " strings, nothing else.";
  const raw = await streamChat(
    { messages: [{ role: "system", content: sys }, { role: "user", content: story }], model: "google/gemini-2.5-flash" },
    () => {}, signal,
  );
  const m = /\[[\s\S]*\]/.exec(raw);
  if (!m) throw new ApiError("לא הצלחתי לפרק את הסיפור לסצנות. נסה שוב.");
  let arr: unknown;
  try { arr = JSON.parse(m[0]); } catch { throw new ApiError("לא הצלחתי לפרק את הסיפור לסצנות. נסה שוב."); }
  const out = Array.isArray(arr) ? arr.map((x) => String(x).trim()).filter(Boolean) : [];
  if (!out.length) throw new ApiError("לא הצלחתי לפרק את הסיפור לסצנות. נסה שוב.");
  return out.slice(0, 12);
}

// ---------- Story: narration + music ----------
export const STORY_VOICES = [
  { id: "he-IL-AvriNeural", label: "אברי (גבר)" },
  { id: "he-IL-HilaNeural", label: "הילה (אישה)" },
] as const;

/** One short Hebrew narration sentence per scene (about 2 words per second of the scene). */
export async function planStoryNarration(story: string, prompts: string[], seconds: number | null, signal?: AbortSignal): Promise<string[]> {
  const maxWords = Math.max(4, Math.round((seconds ?? 5) * 2));
  const sys =
    "You write Hebrew voice-over for a short animated story. For each scene below write ONE short narration sentence in Hebrew, at most " + maxWords + " words, " +
    "warm storyteller tone, no scene numbers, no quotes. Answer with ONLY a JSON array of " + prompts.length + " strings, in the same order.";
  const user = "Story: " + story + "\n\nScenes:\n" + prompts.map((p, i) => (i + 1) + ". " + p).join("\n");
  const raw = await streamChat({ messages: [{ role: "system", content: sys }, { role: "user", content: user }], model: "google/gemini-2.5-flash" }, () => {}, signal);
  const m = /\[[\s\S]*\]/.exec(raw);
  if (!m) throw new ApiError("יצירת טקסט הקריינות נכשלה");
  try {
    const arr = JSON.parse(m[0]) as unknown;
    if (!Array.isArray(arr)) throw new Error("x");
    return prompts.map((_, i) => String(arr[i] ?? "").trim());
  } catch { throw new ApiError("יצירת טקסט הקריינות נכשלה"); }
}

export async function uploadStoryMusic(file: File): Promise<{ id: string }> {
  if (isMockMode()) throw new ApiError("העלאת מוזיקה עובדת רק באתר האמיתי");
  return json("/api/story-music", rawFile(file, false), { retries: 0, timeoutMs: 120_000 });
}

/** Joins the clips, lays Hebrew narration over each scene and mixes background music. Poll with getVideoMerge, download with videoMergeFileUrl. */
export async function startStoryRender(body: {
  clips: { id: string; text: string; speak: boolean }[]; voice: string; subs: boolean; musicId?: string; musicVolume: number; clipVolume: number;
}): Promise<{ id: string }> {
  if (isMockMode()) throw new ApiError("הפקת סרט עם קריינות עובדת רק באתר האמיתי");
  return json("/api/story-render", postJson(body), { retries: 0 });
}

// ---------- Agent memory files (via /api/mem-files) ----------
export type MemAgent = "hermes" | "openclaw";
export interface MemFile { key: string; label: string; limit: number; exists: boolean; text: string; versions: string[] }
export async function getMemFiles(agent: MemAgent): Promise<MemFile[]> {
  if (isMockMode()) {
    return mockDelay([
      { key: "user", label: "עליי", limit: agent === "hermes" ? 1375 : 0, exists: true, text: "מיכאל, מפתח בפתח תקווה. מדבר עברית.\nמעדיף תשובות קצרות וצעד אחרי צעד.", versions: [] },
      { key: "memory", label: "זיכרון", limit: agent === "hermes" ? 2200 : 0, exists: false, text: "", versions: [] },
      { key: "soul", label: "אישיות", limit: 0, exists: true, text: "ענה בעברית, בקצרה.", versions: [] },
    ], 50);
  }
  return (await json<{ files: MemFile[] }>(`/api/mem-files?agent=${enc(agent)}`, { cache: "no-store" }, { retries: 0 })).files;
}
export async function saveMemFile(agent: MemAgent, key: string, text: string): Promise<void> {
  if (isMockMode()) return;
  await request("/api/mem-files", postJson({ agent, key, text }));
}
export async function restoreMemFile(agent: MemAgent, key: string, restore: string): Promise<void> {
  if (isMockMode()) return;
  await request("/api/mem-files", postJson({ agent, key, restore }));
}

// ---------- Bot teams: a manager that builds and runs its own team (via /api/bot-teams) ----------
export interface TeamBot { name: string; role: string; web: boolean; status: "idle" | "working" | "removed"; cost: number; tasks: number; result?: string }
export interface BotTeam {
  id: string; brief: string; model: string; maxBots: number; budget: number; status: "running" | "done" | "stopped" | "failed";
  bots: TeamBot[]; log: { at: number; text: string }[]; cost: number; report: string; error: string; createdAt: number; endedAt?: number;
}
export interface BotTeamSummary { id: string; brief: string; status: BotTeam["status"]; cost: number; bots: number; createdAt: number }
export async function startBotTeam(b: { brief: string; maxBots: number; budget: number; model: string }): Promise<{ id: string }> {
  if (isMockMode()) throw new ApiError("צוות בוטים עובד רק באתר האמיתי");
  return json("/api/bot-teams", postJson(b), { retries: 0 });
}
export async function listBotTeams(): Promise<BotTeamSummary[]> {
  if (isMockMode()) return [];
  return (await json<{ teams: BotTeamSummary[] }>("/api/bot-teams", { cache: "no-store" }, { retries: 0 })).teams;
}
export async function getBotTeam(id: string): Promise<BotTeam> {
  return json(`/api/bot-teams/${enc(id)}`, { cache: "no-store" }, { retries: 0 });
}
export async function stopBotTeam(id: string): Promise<void> { await request(`/api/bot-teams/${enc(id)}/stop`, postJson({})); }
export async function messageBotTeam(id: string, text: string): Promise<void> { await request(`/api/bot-teams/${enc(id)}/message`, postJson({ text })); }
export async function deleteBotTeam(id: string): Promise<void> { await request(`/api/bot-teams/${enc(id)}`, { method: "DELETE" }); }

// ---------- Team room: bots with memory + groups (via /api/team) ----------
export type TeamStatus = "idle" | "work" | "think" | "done";
export interface TBot {
  id: string; name: string; role: string; web: boolean; look: number; status: TeamStatus; cost: number; lastAt: number;
  last: { w: "me" | "bot" | "ev"; t: string; at: number } | null; task: string; findings: string;
}
export interface TGroup { id: string; name: string; context: string; members: string[]; lastAt?: number; last?: { who: string; t: string } | null; sched?: { on: boolean; time: string } | null; project?: boolean }
export interface TGroupMsg { w: "me" | "bot" | "ev"; t: string; at: number; who?: string | undefined; img?: string | undefined }
export interface TGroupFull { id: string; name: string; context: string; members: string[]; sched?: { on: boolean; time: string; text: string } | null; chat: TGroupMsg[] }
export interface TChatMsg { w: "me" | "bot" | "ev"; t: string; at: number; img?: string | undefined }
export interface TBotFull { id: string; name: string; role: string; web: boolean; look: number; status: TeamStatus; memory: string; chat: TChatMsg[]; cost: number; task?: string; findings?: string }
const TM = "/api/team";
const jsonBody = (method: string, body: unknown): RequestInit => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
export async function getTeam(): Promise<{ bots: TBot[]; groups: TGroup[] }> {
  if (isMockMode()) return { bots: [], groups: [] };
  return json(TM, { cache: "no-store" }, { retries: 0 });
}
export async function getTeamBot(id: string): Promise<TBotFull> { return json(`${TM}/bots/${enc(id)}`, { cache: "no-store" }, { retries: 0 }); }
export async function createTeamBot(b: { name: string; role: string; web: boolean; look: number; groupId?: string | undefined; groupName?: string | undefined }): Promise<{ id: string }> {
  if (isMockMode()) throw new ApiError("הצוות עובד רק באתר האמיתי");
  return json(`${TM}/bots`, postJson(b), { retries: 0 });
}
export async function patchTeamBot(id: string, p: Partial<{ name: string; role: string; web: boolean; look: number; memory: string }>): Promise<void> { await request(`${TM}/bots/${enc(id)}`, jsonBody("PATCH", p)); }
export async function deleteTeamBot(id: string): Promise<void> { await request(`${TM}/bots/${enc(id)}`, { method: "DELETE" }); }
export async function clearTeamBot(id: string): Promise<void> { await request(`${TM}/bots/${enc(id)}/clear`, postJson({})); }
/** Starts the work in the background; follow it by polling getTeam / getTeamBot. */
export interface TChatImage { name: string; type: "image/png"; dataUrl: string; publication_approved: false }
export async function chatTeamBot(id: string, text: string, groupId?: string, images?: TChatImage[]): Promise<void> {
  const body: Record<string, unknown> = { text, groupId };
  if (images?.length) body["images"] = images.map((m) => ({ name: m.name, type: m.type, dataUrl: m.dataUrl, publication_approved: false }));
  await request(`${TM}/bots/${enc(id)}/chat`, postJson(body), { retries: 0 });
}
export async function createTeamGroup(g: { name: string; context: string; members: string[] }): Promise<{ id: string }> { return json(`${TM}/groups`, postJson(g), { retries: 0 }); }
export async function patchTeamGroup(id: string, p: Partial<{ name: string; context: string; members: string[]; sched: { on: boolean; time: string; text: string } }>): Promise<void> { await request(`${TM}/groups/${enc(id)}`, jsonBody("PATCH", p)); }
export async function runTeamGroup(id: string): Promise<{ ok: boolean; to?: string }> { return json(`${TM}/groups/${enc(id)}/run`, jsonBody("POST", {})); }
export async function deleteTeamGroup(id: string): Promise<void> { await request(`${TM}/groups/${enc(id)}`, { method: "DELETE" }); }
export async function getTeamGroup(id: string): Promise<TGroupFull> { return json(`${TM}/groups/${enc(id)}`, { cache: "no-store" }, { retries: 0 }); }
/** Without @name the manager answers and delegates; "@name" addresses one member. Follow by polling getTeamGroup. */
export async function chatTeamGroup(id: string, text: string): Promise<{ to: string }> { return json(`${TM}/groups/${enc(id)}/chat`, postJson({ text }), { retries: 0 }); }
/** Screenshot taken by a bot in the cloud browser (event entries carry `img`). */
export const teamShotUrl = (id: string): string => `${TM}/shots/${id}.jpg`;

// ---------- live cloud browser of a bot (screenshots refreshed + remote control) ----------
export interface TLiveInfo { active: boolean; url: string; busy: boolean }
export type TLiveInput =
  | { type: "click"; x: number; y: number }
  | { type: "text"; text: string; submit?: boolean }
  | { type: "key"; key: "Enter" | "Tab" | "Escape" | "Backspace" | "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight" | "PageUp" | "PageDown" }
  | { type: "scroll"; dy: number }
  | { type: "goto"; url: string };
export async function getLiveInfo(botId: string): Promise<TLiveInfo> { return json(`${TM}/live/${enc(botId)}`, { cache: "no-store" }, { retries: 0 }); }
export const liveFrameUrl = (botId: string): string => `${TM}/live/${enc(botId)}/frame.jpg`;
export async function liveInput(botId: string, p: TLiveInput): Promise<void> { await request(`${TM}/live/${enc(botId)}/input`, postJson(p)); }
export async function liveClose(botId: string): Promise<void> { await request(`${TM}/live/${enc(botId)}/close`, postJson({})); }

// ---------- activity feed of all bots ----------
export interface TActEntry { at: number; id: string; who: string; k: "me" | "bot" | "ev"; t: string; img?: string }
export interface TActBot { id: string; name: string; role: string; web: boolean; look: number; status: TeamStatus; task: string; cost: number; lastAt: number; live: boolean }
export async function getActivity(since = 0): Promise<{ act: TActEntry[]; now: number; bots: TActBot[] }> {
  return json(`${TM}/activity?since=${since}`, { cache: "no-store" }, { retries: 0 });
}

export interface TIssue { id: string; at: number; bot: string; gid: string; title: string; sev: "low" | "medium" | "high"; page: string; device: string; steps: string; expected: string; actual: string; prompt: string; img: string; st: "new" | "done" | "ignored" }
export async function getIssues(): Promise<TIssue[]> { const r = await json<{ issues: TIssue[] }>(`${TM}/issues`, { cache: "no-store" }, { retries: 0 }); return r.issues; }
export async function setIssueStatus(id: string, st: TIssue["st"]): Promise<void> { await request(`${TM}/issues/${enc(id)}`, jsonBody("PATCH", { st })); }
export async function deleteIssue(id: string): Promise<void> { await request(`${TM}/issues/${enc(id)}`, { method: "DELETE" }); }
export async function startUserTest(id: string, p: { url: string; goal?: string | undefined; personas: { name: string; desc: string }[] }): Promise<{ ok: boolean; started: number }> { return json(`${TM}/groups/${enc(id)}/usertest`, jsonBody("POST", p)); }
export async function createTeamProject(p: { name: string; url?: string | undefined; brief: string }): Promise<{ id: string }> { return json(`${TM}/projects`, jsonBody("POST", p)); }
export async function stopTeamGroup(id: string): Promise<{ ok: boolean; stopped: number }> { return json(`${TM}/groups/${enc(id)}/stop`, jsonBody("POST", {})); }
export async function stopTeamBot(id: string): Promise<{ ok: boolean; stopped: number }> { return json(`${TM}/bots/${enc(id)}/stop`, jsonBody("POST", {})); }
/** Live cost and token usage from the server ledger (real data, no samples). */
export interface TBudgetCfg { cap: number | null; hard: number; warn: number }
export interface TUsage {
  ok: boolean;
  project: { cost: number; tin: number; tout: number; calls: number };
  byBot: { id: string; name: string; role: string; cost: number; tin: number; tout: number; calls: number; status: string }[];
  runs: { id: string; status: string; kind: string; goal: string; startedAt: number; endedAt: number | null; cost: number; tin: number; tout: number; calls: number }[];
  events: { scope: string; kind: string; at: number }[];
  budgets: { project: TBudgetCfg; run: TBudgetCfg };
  limits: { calls: number };
}
export async function getTeamUsage(gid: string): Promise<TUsage> { return json(`${TM}/usage/${enc(gid)}`, { cache: "no-store" }, { retries: 0 }); }
export async function setTeamBudget(gid: string, p: { scope: "project" | "run"; cap: number | null; warn: number | null; hard: boolean }): Promise<void> { await request(`${TM}/budget/${enc(gid)}`, jsonBody("PUT", p)); }

export type TApprState = "pending" | "approved" | "rejected" | "expired" | "cancelled" | "consumed" | "invalidated";
export interface TApproval { id: string; runId: string; botId: string; botName: string; tool: string; category: string; categoryHe: string; summary: string; target: string; reasons: string[]; state: TApprState; requestedAt: number; decidedAt: number; decidedBy: string; note: string; expiresAt: number; shot: string; result: string }
export interface TPerm { mode: "standard" | "strict"; tools: Record<string, boolean> }
export async function getTeamApprovals(gid: string): Promise<{ ok: boolean; ttlMin: number; perm: TPerm; items: TApproval[] }> { return json(`${TM}/approvals/${enc(gid)}`, { cache: "no-store" }, { retries: 0 }); }
export async function decideTeamApproval(id: string, decision: "approve" | "reject"): Promise<void> { await request(`${TM}/approvals/${enc(id)}/decide`, jsonBody("POST", { decision })); }
export async function setTeamPerm(gid: string, p: { mode?: "standard" | "strict"; tools?: Record<string, boolean> }): Promise<TPerm> { const r = await json<{ perm: TPerm }>(`${TM}/perm/${enc(gid)}`, jsonBody("PUT", p)); return r.perm; }

export interface TRunPause { id: string; botId: string; botName: string; goal: string; status: string; note: string; updatedAt: number; cost: number; recov: number; uncertain: number }
export async function getTeamRuns(gid: string): Promise<{ ok: boolean; autoresume: boolean; items: TRunPause[] }> { return json(`${TM}/runs/${enc(gid)}`, { cache: "no-store" }, { retries: 0 }); }
export async function resumeTeamRun(id: string): Promise<void> { await request(`${TM}/runs/${enc(id)}/resume`, jsonBody("POST", {})); }
export async function discardTeamRun(id: string): Promise<void> { await request(`${TM}/runs/${enc(id)}/discard`, jsonBody("POST", {})); }

// ---------- Podcast script: reuses POST /api/chat (no new endpoint) ----------
export async function generatePodcastScript(prompt: string, model: string, topic: string, hosts: [string, string], onDelta: (t: string) => void, signal?: AbortSignal): Promise<string> {
  if (isMockMode()) {
    await sleep(600);
    const s = mockPodcastScript(topic, hosts[0], hosts[1]);
    onDelta(s);
    return s;
  }
  return streamChat({ messages: [{ role: "user", content: prompt }] as ChatMessage[], model }, onDelta, signal);
}

// ---------- Hermes voice talk (ElevenLabs agent) ----------
// The server holds the API key and issues a short-lived signed URL; the browser never sees a key or an agent id.
/** One server session carries a WebRTC token (preferred) and/or a WebSocket signed URL (fallback). Never an API key. */
export interface VoiceSession { signedUrl?: string | undefined; conversationToken?: string | undefined; maxSeconds: number; remainingToday: number; warnAfterSeconds: number; canExtend: boolean }
/** Shown when the server switch is off. Not an error: the UI shows it as a state and hides "try again". */
export const VOICE_OFF_MESSAGE = "השירות הקולי עדיין לא הופעל.";
const VOICE_ERRORS: Record<string, string> = {
  busy: "שיחה כבר פעילה. סיים אותה ונסה שוב.",
  cooldown: "המתן כמה שניות ונסה שוב.",
  daily_limit: "הגעת למגבלת השיחות להיום.",
  disabled: VOICE_OFF_MESSAGE,
  no_key: "השיחה הקולית עדיין לא הוגדרה בשרת.",
  bad_key: "השיחה הקולית לא מורשית בשרת.",
  origin: "הבקשה נדחתה. פתח את האתר מהכתובת הרגילה.",
  upstream: "אין חיבור לשירות הקול. נסה שוב בעוד רגע.",
  state: "שגיאת שרת. נסה שוב בעוד רגע.",
  daily_minutes: "נגמרה מכסת הדקות להיום.",
  monthly_minutes: "נגמרה מכסת הדקות לחודש.",
  extend_disabled: "הארכת שיחה אינה מופעלת.",
  already_extended: "השיחה כבר הוארכה פעם אחת.",
  no_budget: "אין מספיק דקות במכסה להארכה.",
  agent_limit: "זו כבר המשך המקסימלי של השיחה.",
  no_session: "אין שיחה פעילה להארכה.",
  confirm: "נדרש אישור מפורש להארכה.",
};
export async function startVoiceSession(): Promise<VoiceSession> {
  if (isMockMode()) throw new ApiError("השיחה הקולית זמינה רק באתר האמיתי.", 0);
  let res: Response;
  try { res = await fetch("/api/voice/session", { method: "POST", signal: AbortSignal.timeout(15_000) }); } catch { throw new ApiError(hebrewError(undefined)); }
  let body: { error?: string } & Partial<VoiceSession> = {};
  try { body = await res.json(); } catch { /* keep empty */ }
  const signedUrl = typeof body.signedUrl === "string" && body.signedUrl ? body.signedUrl : undefined;
  const conversationToken = typeof body.conversationToken === "string" && body.conversationToken ? body.conversationToken : undefined;
  if (!res.ok || (!signedUrl && !conversationToken)) throw new ApiError(VOICE_ERRORS[body.error ?? ""] ?? hebrewError(res.status), res.status);
  return { signedUrl, conversationToken, maxSeconds: body.maxSeconds ?? 180, remainingToday: body.remainingToday ?? 0, warnAfterSeconds: body.warnAfterSeconds ?? 1500, canExtend: body.canExtend === true };
}
/** Releases the server-side slot. Never throws; safe to call more than once. */
export async function endVoiceSession(): Promise<void> {
  if (isMockMode()) return;
  try { await fetch("/api/voice/end", { method: "POST", keepalive: true }); } catch { /* the server slot also expires by itself */ }
}
/** Heartbeat: true = keep talking, false = the server says the session is over (hang up). Network errors return null (unknown). */
export async function pingVoiceSession(): Promise<boolean | null> {
  if (isMockMode()) return null;
  try {
    const res = await fetch("/api/voice/ping", { method: "POST", signal: AbortSignal.timeout(8_000) });
    if (!res.ok) return res.status === 401 || res.status === 403 ? false : null;
    const j = (await res.json()) as { active?: boolean };
    return j.active === true;
  } catch {
    return null;
  }
}
/** One explicit extension (the user pressed the button). The server decides if it is allowed; returns the new total length in seconds. */
export async function extendVoiceSession(): Promise<number> {
  if (isMockMode()) throw new ApiError("השיחה הקולית זמינה רק באתר האמיתי.", 0);
  let res: Response;
  try { res = await fetch("/api/voice/extend", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirm: true }), signal: AbortSignal.timeout(10_000) }); } catch { throw new ApiError(hebrewError(undefined)); }
  let body: { error?: string; maxSeconds?: number } = {};
  try { body = await res.json(); } catch { /* keep empty */ }
  if (!res.ok || typeof body.maxSeconds !== "number") throw new ApiError(VOICE_ERRORS[body.error ?? ""] ?? hebrewError(res.status), res.status);
  return body.maxSeconds;
}

// ---------------- Telephony (Hermes / Maya on the phone) ----------------
// Owner-only admin API. The server enforces every rule (auth, approvals, limits); the browser only shows state and sends
// explicit owner actions. No provider credentials ever reach the browser.
export type TelContactKind = "vip" | "allowed" | "blocked";
export interface TelContact { number: string; name: string; kind: TelContactKind }
export interface TelCall { id: string; from: string; to: string; kind: string; name: string; reason: string; state: string; startedAt: number; durationSec: number; costUsd: number; summary: string; decision: { id: string; expiresAt: number } | null; transferBlocked: string }
// Triage (server v3.7, own switch): category and urgency are separate. Older messages have neither field (the server reports category "message" for them).
export type TelCategory = "personal" | "work" | "support" | "message" | "spam";
export type TelUrgency = "low" | "normal" | "high";
export type TelAction = "callback" | "reply" | "review" | "info";
export interface TelTriageInfo { urgSource?: string; autoCategory?: TelCategory; autoUrgency?: TelUrgency; autoAction?: TelAction | ""; reasons?: string[] }
export interface TelMessage { id: string; callId: string; at: number; from: string; name: string; callback: string; subject: string; urgency: string; text: string; read: boolean; source?: "tool" | "post_call" | "browser"; complete?: boolean; category?: TelCategory; action?: TelAction | ""; triage?: TelTriageInfo; manual?: { category?: boolean; urgency?: boolean; action?: boolean; at?: number } }
export interface TelHealth { readiness: { toolToken: boolean; webhookSecret: boolean; mayaNumber: boolean; phoneAgentId: boolean }; lastOk: { init?: number; tool?: number; post?: number }; issues: { kind: string; count: number; last: number }[]; alertsToday: number }
/** A browser message ElevenLabs could not confirm yet (pending) or not within 24 h (unverified). Not a confirmed message. */
export interface TelPendingMessage { id: string; at: number; name: string; callback: string; subject: string; urgency: string; text: string; state: "pending" | "unverified"; tries: number; nextAt: number; deleteAt: number; lastResult: string }
export interface TelOverview {
  enabled: boolean; provider: string; capabilities: { serverTransfer?: boolean; outbound?: boolean };
  limits: { maxConcurrent: number; callsPerDay: number; maxCallSec: number; monthlyBudgetUsd: number; dialsPerDay: number; retentionDays: number };
  usage: { day: string; month: string; callsToday: number; dialsToday: number; costMonthUsd: number };
  settings: { ownerNumber: string; mayaNumber: string; forwardingNumbers: string[]; phoneAgentId?: string; messageNotify?: "urgent" | "all" };
  contacts: TelContact[]; calls: TelCall[]; messages: TelMessage[]; health?: TelHealth;
  history?: { enabled: boolean; deleteEnabled: boolean };
  browserMessages?: { enabled: boolean; agentConfigured: boolean; pending: number; unverified: number };
  pendingMessages?: TelPendingMessage[];
  triage?: { enabled: boolean };
  voiceDiag?: { enabled: boolean; sessions: number };
  outbound?: { enabled: boolean; configured: boolean; monthSpentUsd: number; monthlyBudgetUsd: number };
}
const TEL_ERRORS: Record<string, string> = {
  disabled: "שירות הטלפוניה כבוי.", not_configured: "יש להגדיר את המספר של מאיה (ואת המספר שלך אם יש העברת שיחות) לפני ההפעלה.",
  expired: "פג תוקף הבקשה.", already_decided: "כבר התקבלה החלטה לשיחה הזו.", stale_decision: "הבקשה התעדכנה. רענן את המסך.",
  number: "מספר טלפון לא תקין.", agent_id: "מזהה סוכנת לא תקין (agent_...).", messageNotify: "בחירת התראות לא תקינה.", contact: "איש קשר לא תקין.", loop_owner_is_maya: "המספר שלך לא יכול להיות המספר של מאיה.",
  loop_dial_self: "אי אפשר לחייג למספר של מאיה.", blocked_number: "המספר חסום.", dial_limit: "הגעת למגבלת החיוגים היומית.",
  budget: "הגעת לתקציב החודשי.", number_mismatch: "המספר לא תואם לאישור.", used: "האישור כבר נוצל.", busy: "יש שיחה פעילה.",
  voice_diag_off: "אבחון הקול כבוי.", report: "הדוח לא תקין.", history_unavailable: "אי אפשר לטעון את ההיסטוריה מ-ElevenLabs כרגע.", no_audio: "אין הקלטה לשיחה הזו.", not_found: "השיחה לא נמצאה.", rate: "יותר מדי בקשות. נסה שוב מאוחר יותר.", too_large: "ההקלטה גדולה מדי להשמעה.", delete_failed: "המחיקה ב-ElevenLabs נכשלה, לא נמחק דבר.", conversation_id: "מזהה שיחה לא תקין.", cursor: "בקשת עמוד לא תקינה.", agent: "סוג שיחות לא תקין.",
  category: "קטגוריה לא תקינה.", urgency: "רמת דחיפות לא תקינה.", action: "פעולה לא תקינה.", field: "שדה לא נתמך.", nothing: "אין מה לשנות.",
  provider: "ספק הטלפוניה לא הצליח לחייג.", outbound_disabled: "החיוג היוצא כבוי.", outbound_not_configured: "החיוג היוצא עדיין לא הוגדר בשרת.",
  purpose: "חסרה מטרה לשיחה.", purpose_mismatch: "המטרה לא תואמת לאישור.", number_not_israeli: "אפשר לחייג רק למספרים ישראליים תקינים.", duration_unverified: "לא הצלחתי לוודא את מגבלת אורך השיחה, ולכן לא חויג דבר.",
  name_required: "כתוב את שם האדם או העסק. מאיה חייבת לוודא עם מי היא מדברת לפני שהיא אומרת למה התקשרה.",
  name_sensitive: "השם כולל פרט רגיש או מספר, והוא נאמר בתחילת השיחה. כתוב רק את שם האדם או העסק.",
  purpose_sensitive: "המטרה כוללת מידע רגיש, ולכן מאיה לא תמסור אותה בטלפון. נסח אותה בלי הפרט הזה.",
  purpose_free_message: "מאיה לא מוסרת הודעה חופשית לאדם אחר. נסח שאלה קצרה או בקשה עניינית.",
  purpose_unclear: "יש במטרה מילים שהמערכת לא מכירה. בדוק שאין בהן מידע פרטי.",
  provider_not_supported: "החיוג דרך ספק הטלפוניה הזה חסום, כי הוא היה חושף את מטרת השיחה מראש. לא חויג דבר.",
  purpose_channel_not_configured: "הערוץ המאובטח של מטרת השיחה עדיין לא הוגדר בשרת. לא חויג דבר.",
  agent_not_two_stage: "הסוכנת היוצאת עדיין לא בגרסה שמוודאת עם מי היא מדברת. לא חויג דבר.",
  purpose_in_request: "הבקשה נעצרה, כי מטרת השיחה הייתה נשלחת לספק מראש. לא חויג דבר.",
  unexpected_address: "הבקשה נעצרה, כי היא הופנתה לכתובת לא מוכרת. לא חויג דבר.",
  no_approval: "האישור לא נמצא. לא חויג דבר. בקש אישור חדש.",
  tel_failed: "שגיאה פנימית בשרת הטלפוניה.",
  recent_dial: "חוייג המספר הזה לאחרונה. המתן כמה דקות.", provider_unknown: "לא ברור אם השיחה יצאה. בדוק בהיסטוריה לפני ניסיון נוסף.", active: "אי אפשר למחוק שיחה פעילה.", auth: "אין הרשאה.", origin: "הבקשה נדחתה.",
};
async function telCall<T>(path: string, init?: RequestInit): Promise<T> {
  if (isMockMode()) throw new ApiError("פעולות טלפוניה זמינות רק באתר האמיתי.", 0);
  let res: Response;
  try { res = await fetch(path, { ...init, signal: AbortSignal.timeout(20_000) }); } catch { throw new ApiError(hebrewError(undefined)); }
  let body: Record<string, unknown> = {};
  try { body = await res.json(); } catch { /* keep empty */ }
  if (!res.ok) throw new ApiError(TEL_ERRORS[String(body["error"] ?? "")] ?? hebrewError(res.status), res.status, String(body["error"] ?? ""), body);
  return body as T;
}
export async function getTelOverview(): Promise<TelOverview> {
  if (isMockMode()) { const { mockTelOverview } = await import("@/mocks/telephony"); return structuredClone(mockTelOverview); }
  return telCall<TelOverview>("/api/tel/overview", { cache: "no-store" });
}
export const telDecide = (call_id: string, decision_id: string, action: "approve" | "decline" | "message") => telCall<{ ok: boolean; state: string }>("/api/tel/decide", postJson({ call_id, decision_id, action }));
export const telSetSwitch = (on: boolean) => telCall<{ ok: boolean; enabled: boolean }>("/api/tel/switch", postJson({ on }));
export const telSaveConfig = (body: { settings?: Partial<TelOverview["settings"]>; contacts?: TelContact[] }) => telCall<{ ok: boolean }>("/api/tel/config", postJson(body));
export type TelDialResolve =
  | { status: "ok" | "number"; to: string; name: string; known: boolean }
  | { status: "ambiguous"; options: { to: string; name: string }[] }
  | { status: "none" | "blocked" | "unrecognized" | "invalid_number"; name?: string };
export const telDialResolve = (body: { text?: string; number?: string }) => telCall<TelDialResolve>("/api/tel/dial/resolve", postJson(body));
export const telSetOutSwitch = (on: boolean) => telCall<{ ok: boolean; enabled: boolean }>("/api/tel/switch-out", postJson({ on }));
/** A request in the owner's own words. The server splits it by fixed rules; it stores nothing and never dials. */
export type TelDialParse =
  | { status: "unrecognized" }
  | { status: "ok"; to: string; name: string; known: boolean; purpose: string; later: boolean }
  | { status: "ambiguous"; options: { to: string; name: string }[]; name?: string; purpose: string; later: boolean }
  | { status: "none" | "blocked" | "invalid_number"; name?: string; purpose: string; later: boolean };
export const telDialParse = (text: string) => telCall<TelDialParse>("/api/tel/dial/parse", postJson({ text }));
/** Looks like "מאיה, תתקשרי ל...". Only decides whether to ask the server; the server decides what it means. */
export const looksLikeCallRequest = (t: string) => t.length <= 500 && /(?:^|[\s,ש])(?:תתקשרי?|התקשרי?|תחייגי?|חייגי?|תצלצלי?|צלצלי?|(?:תרימי?|הרימי|הרם)\s+(?:טלפון|צלצול)|תעש[יה]\s+(?:טלפון|שיחה))(?=[\s,.!]|$)/u.test(t) && !/^\s*(?:אל|לא)\s/u.test(t);
export const telDialRequest = (to: string, purpose: string, name = "", okWords: string[] = []) => telCall<{ approval_id: string; to: string; name?: string; purpose?: string; expires_in: number }>("/api/tel/dial/request", postJson({ to, purpose, name, ...(okWords.length ? { ok_words: okWords } : {}) }));
export const telDialConfirm = (approval_id: string, to: string, purpose: string) => telCall<{ ok: boolean; call_id: string }>("/api/tel/dial/confirm", postJson({ approval_id, to, purpose }));
export interface TelOutboundCall { id: string; conversationId: string; to: string; name: string; purpose: string; startedAt: number; durationSec: number; costUsd: number; active: boolean; outcome: string; outcomeText: string; summary: string; summaryReady: boolean; deleteAt: number }
export const getTelOutbound = () => telCall<{ enabled: boolean; calls: TelOutboundCall[]; retentionDays: number }>("/api/tel/outbound", { cache: "no-store" });
export const telDelete = (kind: "call" | "message" | "all_history", id = "") => telCall<{ ok: boolean }>("/api/tel/delete", postJson({ kind, id }));

/** Diagnostic report of one browser call (safe codes only, see lib/voice-diagnostics). `at` is added by the server. */
export type TelVoiceDiagSession = VoiceReport & { at: number };
export interface TelVoiceDiagList { enabled: boolean; retentionDays: number; maxSessions: number; sessions: TelVoiceDiagSession[] }
export async function telVoiceDiagList(): Promise<TelVoiceDiagList> {
  if (isMockMode()) { const { mockVoiceDiag } = await import("@/mocks/telephony"); return structuredClone(mockVoiceDiag); }
  return telCall<TelVoiceDiagList>("/api/tel/voice-diag", { cache: "no-store" });
}
export const telVoiceDiagClear = () => telCall<{ ok: boolean }>("/api/tel/voice-diag/clear", postJson({}));
export const telVoiceDiagSwitch = (on: boolean) => telCall<{ ok: boolean; enabled: boolean }>("/api/tel/voice-diag/switch", postJson({ on }));
/** Fire and forget at the end of a call, only while the server says diagnostics are ON. It never blocks, retries or surfaces an error. */
export function sendVoiceDiag(report: VoiceReport): void {
  if (isMockMode()) return;
  try { void fetch("/api/tel/voice-diag", { ...postJson({ report }), keepalive: true }).catch(() => {}); } catch { /* diagnostics never break anything */ }
}

// Call history and recordings (owner only). Everything is read from ElevenLabs on demand by the server; the browser never gets a key
// or a recording link: the audio comes through the server as bytes and plays from a temporary in-memory blob URL (nothing is saved).
export type TelHistoryAgent = "browser" | "phone" | "outbound";
export interface TelHistoryRow { call?: TelOutboundCall | null; id: string; agent: TelHistoryAgent; source: "web" | "phone" | "other"; startedAt: number; durationSec: number; status: string; result: string; title: string; userMessages: number; language: string; costUsd: number; hasMessage: boolean; titleTranslated?: boolean }
export interface TelHistoryList { agent: TelHistoryAgent; rows: TelHistoryRow[]; nextCursor: string; hasMore: boolean }
export interface TelHistoryTurn { role: "user" | "agent"; text: string; t: number }
export interface TelHistoryItem { id: string; agent: TelHistoryAgent; source: "web" | "phone" | "other"; startedAt: number; durationSec: number; status: string; result: string; terminationReason: string; hasAudio: boolean; audioDeleted: boolean; transcriptDeleted: boolean; hasTranscript: boolean; summary: string; summaryTranslated?: boolean; transcript: TelHistoryTurn[] }
export interface TelDeletePlan { dryRun?: boolean; deleted?: boolean; deleteEnabled?: boolean; plan: { elevenlabs: { conversation: string; audio: boolean; transcript: boolean }; local: { calls: number; messages: number } } }
const telHistoryBase = (agent: TelHistoryAgent) => (agent === "outbound" ? "/api/tel/outbound" : "/api/tel/history");
export const getTelHistory = (agent: TelHistoryAgent, cursor = "") => telCall<TelHistoryList>(`${agent === "outbound" ? "/api/tel/outbound/list" : "/api/tel/history"}?agent=${agent}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, { cache: "no-store" });
export const getTelHistoryItem = (id: string, agent: TelHistoryAgent = "browser") => telCall<TelHistoryItem>(`${telHistoryBase(agent)}/get?id=${encodeURIComponent(id)}`, { cache: "no-store" });
export const telHistoryDelete = (id: string, confirm = false, agent: TelHistoryAgent = "browser") => telCall<TelDeletePlan>(`${telHistoryBase(agent)}/delete`, postJson({ id, confirm }));
export async function getTelHistoryAudio(id: string, agent: TelHistoryAgent = "browser"): Promise<Blob> {
  if (isMockMode()) throw new ApiError("פעולות טלפוניה זמינות רק באתר האמיתי.", 0);
  let res: Response;
  try { res = await fetch(`${telHistoryBase(agent)}/audio?id=${encodeURIComponent(id)}`, { cache: "no-store", signal: AbortSignal.timeout(60_000) }); } catch { throw new ApiError(hebrewError(undefined)); }
  if (!res.ok) { let b: Record<string, unknown> = {}; try { b = await res.json(); } catch { /* keep empty */ } throw new ApiError(TEL_ERRORS[String(b["error"] ?? "")] ?? hebrewError(res.status), res.status); }
  return res.blob();
}
export const telMessageEdit = (id: string, change: { category?: TelCategory; urgency?: TelUrgency; action?: TelAction } | { reset: true }) => telCall<{ ok: boolean }>("/api/tel/message", postJson({ id, ...change }));
export const telPendingAction = (id: string, action: "accept" | "discard") => telCall<{ ok: boolean }>("/api/tel/pending", postJson({ id, action }));

// ---------- War Room: one debate turn = one POST /api/chat with a persona system prompt ----------
export async function debateTurn(
  body: { system: string; user: string; model: string; personaId: string; turnIndex: number },
  onDelta: (fullText: string) => void,
  signal?: AbortSignal,
): Promise<string> {
  if (isMockMode()) {
    const { mockWarRoomLines } = await import("@/mocks/warRoom");
    const pool = mockWarRoomLines[body.personaId] ?? ["(דמו)"];
    const text = pool[Math.min(body.turnIndex, pool.length - 1)]!;
    await sleep(500);
    let acc = "";
    for (const w of text.split(/(\s+)/)) {
      if (signal?.aborted) throw new ApiError("הבקשה בוטלה", 0);
      acc += w; onDelta(acc); await sleep(20);
    }
    return acc;
  }
  return streamChat({ model: body.model, messages: [{ role: "system", content: body.system }, { role: "user", content: body.user }] }, onDelta, signal);
}

// ---------- Consultation room model router: /api/consult/* ----------
// The server picks a model per persona and role (rules + measured data, no AI call), and enforces the per-debate budget
// itself (parallel requests, retries and follow-ups included). The browser only shows the plan, sends locks and ratings.
// Off on the server (feature flag) or unreachable -> consultStatus() is null and the room keeps the existing /api/chat path.
export type ConsultRole = "opening" | "critique" | "verdict" | "followup" | "expert";
export interface ConsultPick {
  model: string; label: string; role: ConsultRole; reason: string; estUsd: number | null; worstUsd?: number | null;
  provider?: string; quality?: number; qualityBasis?: "initial" | "measured"; rated?: number; priceVerified?: boolean;
}
export interface ConsultPlan {
  debateId?: string; estimatedDebateUsd: number; budgetUsd: number; spentUsd: number;
  personas: Record<string, { locked: string | null; roles: Partial<Record<ConsultRole, ConsultPick | null>> }>;
}
export interface ConsultModel { id: string; label: string; provider: string; priceVerified: boolean; usdPer1M: [number, number] | null }
export interface ConsultStatus { enabled: boolean; budgetUsd: number; models: ConsultModel[] }
export interface ConsultTurnMeta { turnId?: string | undefined; model?: string | undefined; costUsd?: number | undefined; costBasis?: string | undefined; fallbackFrom?: string | null | undefined; spentUsd?: number | undefined }
export interface ConsultErrorInfo {
  error?: string | undefined; available?: number | undefined; needed?: number | undefined; hardCapUsd?: number | undefined; model?: string | undefined;
  suggest?: { model?: string; label?: string; estUsd?: number | null } | null | undefined;
}
export class ConsultError extends ApiError {
  constructor(message: string, status: number, public info: ConsultErrorInfo) { super(message, status); }
}
const usd = (v: unknown) => (typeof v === "number" ? `$${v.toFixed(v < 0.01 ? 4 : 3)}` : "");
function consultMessage(status: number, info: ConsultErrorInfo): string {
  switch (info.error) {
    case "budget_exceeded": return `התקציב של הדיון נגמר (נותרו ${usd(info.available)}, נדרשים עד ${usd(info.needed)}). אפשר לאשר תוספת.`;
    case "over_hard_cap": return `הגעת לתקרה הקשיחה של ${usd(info.hardCapUsd)} לדיון.`;
    case "locked_model_failed": case "locked_model_unavailable": return `המודל הנעול (${info.model ?? ""}) לא זמין כרגע. הוא לא הוחלף בלי אישורך.`;
    case "no_model_available": return "אין כרגע מודל עם מחיר מאומת. נסה שוב בעוד כמה דקות.";
    case "models_failed": return "שני מודלים נכשלו ברצף. נסה שוב.";
    case "router_disabled": case "router_unavailable": return "מנהל המודלים כבוי בשרת.";
    case "auth": return "אין הרשאה: הנתונים זמינים רק למנהל המחובר.";
    case "version_conflict": return "הדיון עודכן במקום אחר (חלון או מכשיר נוסף).";
    case "would_remove_lines": return "השמירה נעצרה כדי לא למחוק תשובות שכבר נשמרו.";
    case "not_found": return "הדיון השמור לא נמצא (ייתכן שנמחק).";
    case "confirm_required": return "הפעולה דורשת אישור מפורש.";
    case "too_large": case "too_many_lines": case "line_too_long": return "הדיון גדול מדי לשמירה.";
    case "origin": return "הבקשה נחסמה: מקור לא מורשה.";
    default: return hebrewError(status, info.error);
  }
}
async function consultFetch(path: string, init: RequestInit = {}, timeoutMs = TIMEOUT_MS, signal?: AbortSignal): Promise<Response> {
  const timeout = AbortSignal.timeout(timeoutMs);
  let res: Response;
  try { res = await fetch(path, { ...init, signal: signal ? AbortSignal.any([signal, timeout]) : timeout }); }
  catch {
    if (signal?.aborted) throw new ApiError("הבקשה בוטלה", 0);
    if (timeout.aborted) throw new ApiError(hebrewError(408), 408);
    throw new ApiError(hebrewError(undefined));
  }
  if (res.ok) return res;
  let info: ConsultErrorInfo = {};
  try { info = (await res.json()) as ConsultErrorInfo; } catch { /* not JSON */ }
  throw new ConsultError(consultMessage(res.status, info), res.status, info);
}
const consultJson = async <T,>(path: string, body?: unknown): Promise<T> =>
  (await (await consultFetch(path, body === undefined ? {} : postJson(body))).json()) as T;

/** null = use the existing path (router off, unreachable, or demo mode). Never throws. */
export async function consultStatus(): Promise<ConsultStatus | null> {
  if (isMockMode()) return null;
  try { const s = await consultJson<ConsultStatus>("/api/consult/status"); return s && s.enabled ? s : null; } catch { return null; }
}
export const consultOpenDebate = (locks: Record<string, string>) => consultJson<ConsultPlan & { debateId: string }>("/api/consult/debate", { locks });
export const consultLock = (debateId: string, persona: string, model: string | null) => consultJson<ConsultPlan>(`/api/consult/debate/${enc(debateId)}/locks`, { persona, model });
export const consultApprove = (debateId: string, addUsd: number) => consultJson<ConsultPlan>(`/api/consult/debate/${enc(debateId)}/approve`, { addUsd });
export const consultFeedback = (turnId: string, rating: 1 | -1) => consultJson<{ ok: boolean }>("/api/consult/feedback", { turnId, rating });

/** One routed debate turn: streams the answer like /api/chat and returns the server's record of what it cost. */
export async function consultTurn(
  body: { debateId: string; persona: string; role: ConsultRole; system: string; user: string },
  onDelta: (fullText: string) => void,
  signal?: AbortSignal,
): Promise<{ text: string; meta: ConsultTurnMeta }> {
  const res = await consultFetch("/api/consult/turn", postJson(body), 180_000, signal);
  if (!res.body) throw new ApiError("הדפדפן לא תומך בהזרמת תשובות");
  const reader = res.body.getReader(); const decoder = new TextDecoder("utf-8");
  let buffer = "", text = "", interrupted = false; const meta: ConsultTurnMeta = {};
  try {
    for (;;) {
      const { value, done } = await reader.read(); if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n"); buffer = lines.pop() || "";
      for (const line of lines) {
        const t = line.trim(); if (!t.startsWith("data:")) continue;
        const p = t.slice(5).trim(); if (!p || p === "[DONE]") continue;
        try {
          const j = JSON.parse(p);
          if (j?.consult) { if (j.consult.error) interrupted = true; else Object.assign(meta, j.consult); continue; }
          const d = j?.choices?.[0]?.delta?.content;
          if (d) { text += d; onDelta(text); }
        } catch { /* incomplete chunk */ }
      }
    }
  } catch {
    if (signal?.aborted) throw new ApiError("הבקשה בוטלה", 0);
    throw new ApiError("החיבור לשרת נקטע באמצע התשובה. נסה שוב.");
  }
  if (interrupted) throw new ApiError("התשובה נקטעה באמצע. נסה שוב.");
  if (!text.trim()) throw new ApiError("לא התקבלה תשובה מהשרת");
  return { text, meta };
}

// ---------- Consultation room monitoring: GET /api/consult/monitor (owner only on the server; numbers only, no debate text) ----------
export interface ConsultMonGroup {
  key: string; replies: number; ok: number; failed: number; truncated: number; costUsd: number; avgCostUsd: number | null;
  ttftP50: number | null; ttftP90: number | null; totalP50: number | null; totalP90: number | null; overWorst: number; noCostData: number;
}
export interface ConsultMonDebate {
  id: string; createdAt: number; replies: number; failed: number; truncated: number; spentUsd: number; budgetUsd: number;
  usedPct: number | null; reservedUsd: number; refusals: number; overBudget: boolean;
}
export interface ConsultMonAlert { key: string; kind: string; title: string; text: string; state: "open" | "closed"; firstAt: number; lastAt: number; count: number; notifiedAt: number | null; ackedAt: number | null }
export interface ConsultMonitor {
  days: number; from: number; generatedAt: number;
  totals: { replies: number; failed: number; truncated: number; costUsd: number; debates: number; budgetRefusals: number; overBudgetDebates: number; overWorst: number; todayUsd: number };
  byModel: ConsultMonGroup[]; byPersona: ConsultMonGroup[]; byRole: ConsultMonGroup[];
  byDay: { day: string; replies: number; failed: number; costUsd: number }[];
  debates: ConsultMonDebate[]; alerts: ConsultMonAlert[];
  thresholds: { dailySpendUsd: number; debateWarnPct: number; failStreak: number; truncPer24h: number; spikeFactor: number; maxPushPerDay: number };
}
export async function consultMonitor(days: number): Promise<ConsultMonitor> {
  if (isMockMode()) {
    const { mockConsultMonitor } = await import("@/mocks/consultMonitor");
    return mockDelay(mockConsultMonitor(days), 200);
  }
  return (await (await consultFetch(`/api/consult/monitor?days=${enc(String(days))}`, { cache: "no-store" })).json()) as ConsultMonitor;
}
export const consultAckAlert = (key: string) => consultJson<{ ok: boolean }>("/api/consult/monitor/ack", { key });

// ---------- Saved consultation-room debates: /api/consult/saved (owner only on the server) ----------
// The server keeps the debate text; the browser only sends the latest state with a version number (stale or duplicate
// saves are refused there). Continuing a saved debate with a NEW budget is a separate, explicitly confirmed call.
export interface SavedBudget { id: string; budgetUsd: number; spentUsd: number; remainingUsd: number }
export interface SavedLine { persona: "maverick" | "skeptic" | "strategist" | "ceo"; round: number; text: string; meta?: { turnId?: string | undefined; model?: string | undefined; costUsd?: number | undefined; costBasis?: string | undefined; fallbackFrom?: string | null | undefined } }
export interface SavedDebateSummary {
  id: string; title: string; intensity: "calm" | "heated"; status: "running" | "stopped" | "done"; step: number; version: number;
  createdAt: number; updatedAt: number; replies: number; costUsd: number; models: string[]; budgets: SavedBudget[];
}
export interface SavedDebate extends SavedDebateSummary { dilemma: string; lines: SavedLine[] }
export type SavedSort = "updated" | "created" | "cost" | "title";
const savedMsg = (e: unknown, fallback: string) => (e instanceof ApiError ? e : new ApiError(fallback));
/** Saving needs the real server; the demo (mock) mode has no saving. */
export const savedAvailable = () => !isMockMode();
export async function savedList(q: string, sort: SavedSort): Promise<{ items: SavedDebateSummary[]; limit: number }> {
  if (isMockMode()) {
    const { mockSavedList } = await import("@/mocks/consultSaved");
    return mockDelay(mockSavedList(q, sort), 150);
  }
  const p = new URLSearchParams(); if (q.trim()) p.set("q", q.trim()); p.set("sort", sort);
  return (await (await consultFetch(`/api/consult/saved?${p.toString()}`, { cache: "no-store" })).json()) as { items: SavedDebateSummary[]; limit: number };
}
export async function savedGet(id: string): Promise<SavedDebate> {
  return (await (await consultFetch(`/api/consult/saved/${enc(id)}`, { cache: "no-store" })).json()) as SavedDebate;
}
export const savedCreate = (b: { clientKey: string; dilemma: string; intensity: "calm" | "heated"; budgetId?: string | undefined }) =>
  consultJson<SavedDebate>("/api/consult/saved", b);
export async function savedSave(id: string, b: { version: number; lines: SavedLine[]; step: number; status: "running" | "stopped" | "done"; budgetId?: string | undefined; allowShrink?: boolean }, keepalive = false) {
  const init = { ...postJson(b), ...(keepalive ? { keepalive: true } : {}) };
  return (await (await consultFetch(`/api/consult/saved/${enc(id)}`, init, 30_000)).json()) as { saved?: boolean; duplicate?: boolean; version: number };
}
export const savedDelete = (id: string) => consultJson<{ deleted: boolean; walTruncated: boolean; vacuumed: boolean }>(`/api/consult/saved/${enc(id)}/delete`, { confirm: true });
export const savedContinue = (id: string) => consultJson<ConsultPlan & { debateId: string; saved: SavedDebate }>(`/api/consult/saved/${enc(id)}/continue`, { confirm: true });
export { savedMsg };
