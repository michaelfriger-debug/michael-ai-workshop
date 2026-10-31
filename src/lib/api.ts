// The ONLY module that talks to the backend.
// Request/response shapes are copied from legacy/public/index.html (the working reference client).
// No API keys or credentials here — the server holds them.
import * as mock from "@/mocks/data";

export const TIMEOUT_MS = 60_000;

export function isMockMode(): boolean {
  if (import.meta.env['VITE_USE_MOCKS'] === "true") return true;
  if (typeof window === "undefined") return true; // SSR: never call the VPS from the server render
  return window.location.hostname.includes("lovable");
}

export class ApiError extends Error {
  constructor(message: string, public status?: number) {
    super(message);
  }
}

function hebrewError(status?: number, serverMsg?: string): string {
  if (status === undefined) return "אין חיבור לשרת. בדוק את החיבור ונסה שוב.";
  if (status === 408 || status === 504) return "השרת לא הגיב תוך 60 שניות";
  if (status === 404) return "הפריט לא נמצא בשרת";
  if (status === 413) return "הקובץ גדול מדי";
  if (status === 429) return "יותר מדי בקשות. נסה שוב בעוד רגע.";
  if (status >= 500) return "שגיאת שרת. נסה שוב בעוד רגע.";
  return serverMsg ? `הבקשה נכשלה: ${serverMsg}` : "הבקשה נכשלה";
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const enc = encodeURIComponent;

/** fetch with 60s timeout, Hebrew errors, and retry (GET only, network/5xx). */
async function request(path: string, init: RequestInit = {}, opts: { retries?: number; signal?: AbortSignal } = {}): Promise<Response> {
  const method = (init.method ?? "GET").toUpperCase();
  const retries = opts.retries ?? (method === "GET" ? 2 : 0);
  for (let attempt = 0; ; attempt++) {
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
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

async function json<T>(path: string, init?: RequestInit, opts?: { retries?: number; signal?: AbortSignal }): Promise<T> {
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
export interface ChatMessage { role: "user" | "assistant" | "system"; content: string }
type Items<T> = { items: T[] };
export type WorkspaceSection = "agents" | "tasks" | "prompts" | "files";

// ---------- Models ----------
export async function getModels(): Promise<{ models: ApiModel[]; defaultModel?: string }> {
  if (isMockMode()) return mockDelay({ models: mock.models.map((m) => ({ id: m.id, name: `${m.label} · ${m.provider}` })), defaultModel: mock.defaultModel }, 50);
  return json("/api/models", { cache: "no-store" });
}

// ---------- Global chat: POST /api/chat (SSE stream, OpenAI-style deltas) ----------
export async function streamChat(
  body: { messages: ChatMessage[]; model: string; workspaceId?: string | null; chatId?: string | null; attachmentIds?: string[] },
  onDelta: (fullText: string) => void,
  signal?: AbortSignal,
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
    return acc;
  }
  const res = await request("/api/chat", postJson(body), { retries: 0, ...(signal ? { signal } : {}) });
  if (!res.body) throw new ApiError("הדפדפן לא תומך בהזרמת תשובות");
  const reader = res.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "", answer = "";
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
        const delta = JSON.parse(payload)?.choices?.[0]?.delta?.content;
        if (delta) { answer += delta; onDelta(answer); }
      } catch { /* incomplete chunk */ }
    }
  }
  if (!answer.trim()) throw new ApiError("לא התקבלה תשובה מהשרת");
  return answer;
}

// ---------- Chat attachments: POST /api/chat/attachments (raw body) ----------
export async function uploadChatAttachment(file: File): Promise<ApiAttachment> {
  if (isMockMode()) return mockDelay({ id: crypto.randomUUID(), name: file.name, size: file.size, type: file.type });
  const r = await json<{ success?: boolean; attachment?: ApiAttachment; error?: string }>("/api/chat/attachments", rawFile(file));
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
export async function uploadWorkspaceFile(workspaceId: string, file: File) {
  if (isMockMode()) return mockDelay({ success: true });
  return jsonOk<{ success?: boolean; error?: string }>(`/api/workspaces/${enc(workspaceId)}/files/upload`, rawFile(file));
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
  const r = await json<{ answer?: string }>(`${chatPath(workspaceId, chatId)}/reply`, postJson({ ...body, content: body.content || "נתח את הקבצים המצורפים." }), { retries: 0, ...(signal ? { signal } : {}) });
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
