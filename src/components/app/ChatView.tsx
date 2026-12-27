import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent, type ReactNode } from "react";
import { AlertCircle, ArrowUp, Camera, Plus, Check, ChevronDown, Copy, FileText, Globe, Image as ImageIcon, Mic, MonitorPlay, Languages, Paperclip, Pencil, RefreshCw, Square, Star, Volume2, VolumeX, X, Zap } from "lucide-react";
import { CameraSheet } from "@/components/app/CameraSheet";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { Attachment, Message } from "@/mocks/data";
import { toast } from "sonner";
import { useNavigate } from "@tanstack/react-router";
import { ApiError, CHAT_ACCEPT, HERMES_MODEL, MAX_UPLOAD_BYTES, getModels, generateImage, getWorkspaceList, isMockMode, looksLikeCallRequest, streamChat, uploadChatAttachment, workspaceReply, type ApiModel, type ChatUsage } from "@/lib/api";
import { autoTitle, createLocalChat, getLocalChat, getStoredModel, saveLocalChat, setStoredModel, useLocalChats, type LegacyMessage } from "@/lib/chatStore";
import { applyListCommand, parseListCommand } from "@/lib/hermesLists";
import { useServerSpeech } from "@/hooks/use-server-speech";
import { useWakeLock } from "@/hooks/use-wake-lock";
import { setChatActive } from "@/lib/activeChats";
import { ARCHIVE_ACCEPT, archiveToText, extractArchive, isArchive } from "@/lib/archive";
import { usePrompts, type PromptTemplate } from "@/lib/promptStore";
import { useApi } from "@/lib/useApi";
import { Markdown } from "./Markdown";
import { PageHeader } from "./PageHeader";
import { ChatActions } from "./ChatActions";
import { speak, stopSpeaking } from "@/lib/voice";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { openClawOptions, splitThinking, underlyingModelId } from "@/lib/openclawPresentation";
import { ThinkingMessage } from "./ThinkingMessage";
import { useBrowserTakeover } from "./BrowserTakeover";
import { liveAgentForModel } from "@/lib/liveBrowser";
import { VoiceCallButton } from "./VoiceCallButton";
import { VoiceAvatar } from "./VoiceAvatar";
import { HermesReminderCard } from "./HermesReminderCard";
import { CallCard } from "@/components/telephony/CallCard";
import { parseReminder, type ReminderDraft } from "@/lib/hermesReminders";

/** Shrinks big screenshots/photos before upload (max 1800px, JPEG) so they upload fast and fit model limits. */
async function shrinkImage(file: File): Promise<File> {
  if (!file.type.startsWith("image/") || file.type === "image/gif" || file.size < 800_000) return file;
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 1800 / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * k);
    canvas.height = Math.round(bmp.height * k);
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.85));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" });
  } catch { return file; }
}

// ---------- OpenRouter model list (public endpoint, no API key) ----------
const OR_CACHE_KEY = "michael-ai-openrouter-models";
const FAV_KEY = "michael-ai-model-favorites";
const OR_TTL = 24 * 60 * 60 * 1000;
/** Same rule as the server's getAllowedModel(): "provider/model-name". */
export const OPENROUTER_ID = /^[a-z0-9][a-z0-9-]*\/[A-Za-z0-9][A-Za-z0-9._:-]*$/;

type ModelOption = { id: string; name: string; icon?: string | undefined; price?: string | undefined; tools?: boolean | undefined; image?: boolean | undefined; reasoning?: boolean | undefined; available?: boolean | undefined };

/** True when the cached OpenRouter list says this model outputs images. */
/** Default model for the 🎨 image button. */
const DEFAULT_IMAGE_MODEL = "google/gemini-2.5-flash-image";
function isImageModelId(id: string): boolean {
  if (id === DEFAULT_IMAGE_MODEL) return true;
  const cached = readJson<{ models?: ModelOption[] } | null>(OR_CACHE_KEY, null);
  return !!cached?.models?.find((m) => m.id === id)?.image;
}

const AGENT_MODE_KEY = "michael-ai-agent-mode";

// Minimal typings for the browser Speech Recognition API (Chrome/Edge expose it as webkitSpeechRecognition)
interface SpeechRecResult { isFinal: boolean; 0: { transcript: string } }
interface SpeechRec {
  lang: string; continuous: boolean; interimResults: boolean;
  start(): void; stop(): void;
  onresult: ((e: { results: ArrayLike<SpeechRecResult> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
}
function getSpeechRecognition(): (new () => SpeechRec) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: new () => SpeechRec; webkitSpeechRecognition?: new () => SpeechRec };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** Models that run as an agent with their own cloud browser (Hermes, OpenClaw). */
export const canBrowse = (id: string) => id === "hermes-agent" || id.startsWith("openclaw:");

function readJson<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
}
function writeJson(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full or blocked */ }
}
/** Price per 1M tokens, input / output. */
function priceLabel(p?: { prompt?: string; completion?: string }): string | undefined {
  const i = Number(p?.prompt), o = Number(p?.completion);
  if (!Number.isFinite(i) || !Number.isFinite(o)) return undefined;
  if (i === 0 && o === 0) return "חינם";
  return `$${(i * 1e6).toFixed(2)} / $${(o * 1e6).toFixed(2)} ל־1M`;
}
/** Hide models that aren't for chat: safety filters, embeddings, speech, rerankers. */
const NON_CHAT = /(guard|embed|moderat|rerank|tts|whisper|transcri|speech)/i;
const isChatModel = (m: { id: string; name: string }) => !NON_CHAT.test(m.id) && !NON_CHAT.test(m.name);

/** Image models: show an approximate price per picture instead of per 1M tokens.
 *  Uses pricing.image_output when OpenRouter gives it; otherwise ~1,290 output tokens per image (Gemini's size). */
function imagePriceLabel(p?: { completion?: string; image_output?: string }): string | undefined {
  const per = Number(p?.image_output);
  if (Number.isFinite(per) && per > 0) return `~$${per.toFixed(3)} לתמונה`;
  const o = Number(p?.completion);
  if (!Number.isFinite(o) || o <= 0) return undefined;
  return `~$${(o * 1290).toFixed(3)} לתמונה (הערכה)`;
}

async function fetchOpenRouterModels(): Promise<ModelOption[]> {
  const res = await fetch("https://openrouter.ai/api/v1/models", { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(String(res.status));
  const j = (await res.json()) as { data?: { id: string; name?: string; pricing?: { prompt?: string; completion?: string; image_output?: string }; architecture?: { output_modalities?: string[] }; supported_parameters?: string[] }[] };
  const list: ModelOption[] = (j.data ?? [])
    .filter((m) => typeof m.id === "string" && OPENROUTER_ID.test(m.id))
    .filter((m) => !m.architecture?.output_modalities || m.architecture.output_modalities.includes("text") || m.architecture.output_modalities.includes("image"))
    .filter((m) => isChatModel({ id: m.id, name: m.name || m.id }))
    .map((m) => ({ id: m.id, name: m.name || m.id, price: m.architecture?.output_modalities?.includes("image") ? imagePriceLabel(m.pricing) : priceLabel(m.pricing), tools: (m.supported_parameters ?? []).includes("tools"), image: !!m.architecture?.output_modalities?.includes("image"), reasoning: (m.supported_parameters ?? []).includes("reasoning") }));
  list.sort((a, b) => a.name.localeCompare(b.name));
  writeJson(OR_CACHE_KEY, { at: Date.now(), models: list });
  return list;
}

function SectionLabel({ children }: { children: ReactNode }) {
  return <li role="presentation" className="px-3 pt-2 pb-1 text-xs text-muted-foreground">{children}</li>;
}

export function ModelSelector({ value, onChange, openClawOnly = false }: { value: string; onChange: (v: string) => void; openClawOnly?: boolean }) {
  const [open, setOpen] = useState(false);
  const [models, setModels] = useState<ApiModel[]>([]);
  const [orModels, setOrModels] = useState<ModelOption[]>([]);
  const [orAt, setOrAt] = useState(0);
  const [loadingOr, setLoadingOr] = useState(false);
  const [favs, setFavs] = useState<string[]>([]);
  const [query, setQuery] = useState("");

  useEffect(() => {
    getModels().then((d) => setModels(d.models)).catch(() => setModels([]));
    const cached = readJson<{ at: number; models: ModelOption[] } | null>(OR_CACHE_KEY, null);
    if (cached && Array.isArray(cached.models)) { setOrModels(cached.models.filter(isChatModel)); setOrAt(cached.at || 0); }
    const f = readJson<string[]>(FAV_KEY, []);
    setFavs(Array.isArray(f) ? f : []);
  }, []);

  const refresh = async (silent: boolean) => {
    if (loadingOr) return;
    setLoadingOr(true);
    try {
      const list = await fetchOpenRouterModels();
      setOrModels(list);
      setOrAt(Date.now());
      if (!silent) toast.success(`עודכנו ${list.length} מודלים מ־OpenRouter`);
    } catch {
      if (!silent) toast.error("עדכון המודלים מ־OpenRouter נכשל");
    } finally {
      setLoadingOr(false);
    }
  };

  // Refresh automatically when the cached list is older than 24 hours.
  useEffect(() => {
    if (open && Date.now() - orAt > OR_TTL) void refresh(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const toggleFav = (id: string) => {
    setFavs((p) => {
      const next = p.includes(id) ? p.filter((x) => x !== id) : [...p, id];
      writeJson(FAV_KEY, next);
      return next;
    });
  };

  const byId = new Map<string, ModelOption>();
  orModels.forEach((m) => byId.set(m.id, m));
  models.forEach((m) => byId.set(m.id, { ...byId.get(underlyingModelId(m.id)), id: m.id, name: m.name, icon: m.icon }));
  const serverIds = new Set(models.map((m) => m.id));
  const discovered = openClawOnly ? openClawOptions(orModels, serverIds) : [];
  discovered.forEach((m) => { if (!byId.has(m.id)) byId.set(m.id, m); });

  const q = query.trim().toLowerCase();
  const match = (m: ModelOption) => !q || m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q);
  const favList = favs.filter((id) => !openClawOnly || (id.startsWith("openclaw:") && serverIds.has(id))).map((id) => byId.get(id) ?? { id, name: id }).filter(match);
  const serverList: ModelOption[] = models.filter((m) => (!openClawOnly || m.id.startsWith("openclaw:")) && !favs.includes(m.id)).map((m) => byId.get(m.id) ?? m).filter(match);
  const imageList = openClawOnly ? [] : orModels.filter((m) => m.image && !serverIds.has(m.id) && !favs.includes(m.id) && match(m));
  const orList = (openClawOnly ? discovered.filter((m) => !serverIds.has(m.id) && match(m)) : orModels.filter((m) => !m.image && !serverIds.has(m.id) && !favs.includes(m.id) && match(m))).slice(0, 80);
  const nothing = favList.length + serverList.length + imageList.length + orList.length === 0;

  const label = byId.get(value)?.name ?? value;

  const pick = (id: string) => { if (openClawOnly && !serverIds.has(id)) return; onChange(id); setOpen(false); setQuery(""); };
  const row = (m: ModelOption) => {
    const fav = favs.includes(m.id);
    return (
      <li key={m.id} className="flex items-center">
        <Button variant="ghost"
          role="option"
          disabled={m.available === false}
          aria-selected={m.id === value}
          onClick={() => pick(m.id)}
          className={cn("flex h-auto min-h-11 min-w-0 flex-1 flex-col items-start justify-center whitespace-normal rounded-md px-3 py-1 text-start text-sm", m.id === value && "bg-accent font-medium")}
        >
          <span className="flex w-full min-w-0 items-center gap-1.5">
            <span className="truncate">{m.icon ? `${m.icon} ` : ""}{m.name}</span>
            {m.reasoning && <span className="shrink-0 rounded bg-accent px-1.5 py-0.5 text-[10px] text-accent-foreground">חשיבה</span>}
            {canBrowse(m.id) ? (
              <MonitorPlay className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-label="יכול לגלוש בדפדפן" />
            ) : (m.image ?? byId.get(m.id)?.image) ? (
              <span className="flex shrink-0 items-center gap-1 rounded-md bg-fuchsia-100 px-1.5 py-0.5 text-[10px] font-medium text-fuchsia-700 dark:bg-fuchsia-950 dark:text-fuchsia-300">
                <ImageIcon className="size-3" aria-hidden /> תמונה
              </span>
            ) : (m.tools ?? byId.get(m.id)?.tools) ? (
              <Globe className="size-3.5 shrink-0 text-sky-600 dark:text-sky-400" aria-label="יכול לגלוש במצב סוכן" />
            ) : null}
          </span>
          {m.price && <span className="text-xs text-muted-foreground">{m.price}</span>}
          {m.available === false && <span className="text-xs text-muted-foreground">לא מוגדר בשרת</span>}
        </Button>
        <Button variant="ghost"
          aria-label={fav ? "הסר ממועדפים" : "הוסף למועדפים"}
          onClick={() => toggleFav(m.id)}
          className="grid size-11 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-accent"
        >
          <Star className={cn("size-4", fav && "fill-current text-amber-500")} />
        </Button>
      </li>
    );
  };

  return (
    <div className="relative">
      <button onClick={() => setOpen(!open)} aria-haspopup="listbox" aria-expanded={open} className="flex min-h-11 items-center gap-2 rounded-lg border border-border px-3 text-sm font-normal hover:bg-accent">
        <span className="max-w-[45vw] truncate">{label}</span>
        <ChevronDown className="size-4" />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-30 bg-black/30 sm:bg-transparent" onClick={() => { setOpen(false); setQuery(""); }} />
          {/* Phone: centered sheet inside the screen. Desktop: dropdown under the button. */}
          <div className="fixed inset-x-3 top-16 z-40 flex max-h-[75dvh] flex-col rounded-xl border border-border bg-popover p-1 shadow-xl sm:absolute sm:inset-x-auto sm:top-full sm:left-0 sm:mt-1 sm:max-h-[70vh] sm:w-80 sm:rounded-lg">
            <div className="flex items-center gap-1 p-1">
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="חיפוש מודל…"
                aria-label="חיפוש מודל"
                className="min-h-11 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-base outline-none"
              />
              <button
                aria-label="עדכן מודלים מ־OpenRouter"
                title="עדכן מודלים מ־OpenRouter"
                onClick={() => { void refresh(false); }}
                disabled={loadingOr}
                className="grid size-11 shrink-0 place-items-center rounded-md hover:bg-accent disabled:opacity-50"
              >
                <RefreshCw className={cn("size-4", loadingOr && "animate-spin")} />
              </button>
            </div>
            <ul role="listbox" className="min-h-0 flex-1 overflow-y-auto">
              {favList.length > 0 && <><SectionLabel>מועדפים</SectionLabel>{favList.map(row)}</>}
              {serverList.length > 0 && <><SectionLabel>{openClawOnly ? "OpenClaw · מודלים זמינים" : "מודלים קבועים"}</SectionLabel>{serverList.map(row)}</>}
              {imageList.length > 0 && <><SectionLabel>🎨 יצירת תמונות</SectionLabel>{imageList.map(row)}</>}
              {orList.length > 0 && <><SectionLabel>{openClawOnly ? "מודלי חשיבה וקוד · דורשים הגדרה בשרת" : "OpenRouter"}</SectionLabel>{orList.map(row)}</>}
              {orModels.length === 0 && !loadingOr && <li className="px-3 py-2 text-xs text-muted-foreground">לחץ על ↻ כדי לטעון את כל המודלים מ־OpenRouter</li>}
              {loadingOr && orModels.length === 0 && <li className="px-3 py-2 text-xs text-muted-foreground">טוען מודלים…</li>}
              {nothing && q && <li className="px-3 py-2 text-sm text-muted-foreground">לא נמצאו מודלים</li>}
            </ul>
            <div className="flex flex-wrap items-center justify-between gap-x-3 border-t border-border px-3 py-1 text-[11px] text-muted-foreground">
              <span className="flex items-center gap-1">
                <MonitorPlay className="size-3 text-emerald-600 dark:text-emerald-400" /> סוכן עם דפדפן
              </span>
              <span className="flex items-center gap-1">
                <Globe className="size-3 text-sky-600 dark:text-sky-400" /> גולש במצב סוכן
              </span>
              <span className="flex items-center gap-1">
                <ImageIcon className="size-3 text-fuchsia-600 dark:text-fuchsia-400" /> יוצר תמונות
              </span>
              {orAt > 0 && <span>עודכן: {new Date(orAt).toLocaleString("he-IL", { dateStyle: "short", timeStyle: "short" })}</span>}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/** UI message + optional OpenRouter usage (kept in the same localStorage structure). */
type CostedMessage = Message & { cost?: number | undefined; tokensIn?: number | undefined; tokensOut?: number | undefined; images?: string[] | undefined };

/** $0.0004 for tiny amounts, $0.012 / $1.23 for bigger ones. */
function fmtCost(c: number): string {
  if (c === 0) return "$0";
  if (c < 0.01) return `$${c.toFixed(4)}`;
  if (c < 1) return `$${c.toFixed(3)}`;
  return `$${c.toFixed(2)}`;
}

/** "Today, 14:32" / "Yesterday, 09:10" / "31.10.2026, 14:32" */
function fmtWhen(ts: number | undefined): string {
  if (!ts) return "";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  const time = d.toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" });
  const today = new Date();
  const yest = new Date(today);
  yest.setDate(today.getDate() - 1);
  const date = d.toDateString() === today.toDateString() ? "היום"
    : d.toDateString() === yest.toDateString() ? "אתמול"
    : d.toLocaleDateString("he-IL", { day: "2-digit", month: "2-digit", year: "numeric" });
  return `${date}, ${time}`;
}

// ---------- Translate a message in place ----------
const TRANSLATE_MODEL = "google/gemini-2.5-flash";
const LANGS = [
  { label: "עברית", en: "Hebrew" },
  { label: "English", en: "English" },
  { label: "Русский", en: "Russian" },
  { label: "العربية", en: "Arabic" },
  { label: "Español", en: "Spanish" },
];
type TranslateState = { lang: string; text: string; loading: boolean; error?: string } | null;

function useTranslation(source: string) {
  const [state, setState] = useState<TranslateState>(null);
  const [menu, setMenu] = useState(false);
  const ctrlRef = useRef<AbortController | null>(null);
  useEffect(() => () => { ctrlRef.current?.abort(); }, []);
  const run = async (lang: { label: string; en: string }) => {
    setMenu(false);
    ctrlRef.current?.abort();
    const ctrl = new AbortController();
    ctrlRef.current = ctrl;
    setState({ lang: lang.label, text: "", loading: true });
    try {
      const out = await streamChat(
        {
          messages: [{ role: "user", content: `Translate the following text to ${lang.en}. Return only the translation, with no explanations and no quotes. Keep the formatting (lists, line breaks, markdown) as in the original.\n\n${source}` }],
          model: TRANSLATE_MODEL, workspaceId: null, chatId: null, attachmentIds: [],
        },
        (t) => setState((cur) => (cur ? { ...cur, text: t } : cur)),
        ctrl.signal,
      );
      setState({ lang: lang.label, text: out.trim(), loading: false });
    } catch (e) {
      if (e instanceof ApiError && e.status === 0) return;
      setState({ lang: lang.label, text: "", loading: false, error: e instanceof Error ? e.message : "התרגום נכשל" });
    }
  };
  const close = () => { ctrlRef.current?.abort(); setState(null); };
  return { state, menu, setMenu, run, close };
}
type Tr = ReturnType<typeof useTranslation>;

function TranslateButton({ tr, className }: { tr: Tr; className?: string }) {
  return (
    <div className="relative">
      <button type="button" onClick={() => tr.setMenu(!tr.menu)} aria-label="תרגם" aria-haspopup="menu" aria-expanded={tr.menu} title="תרגם"
        className={cn("grid size-7 place-items-center rounded-md hover:bg-black/10 dark:hover:bg-white/10", className)}>
        <Languages className="size-3.5" />
      </button>
      {tr.menu && (
        <>
          <div className="fixed inset-0 z-20" onClick={() => tr.setMenu(false)} />
          <div role="menu" className="absolute bottom-full start-0 z-30 mb-1 w-36 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg">
            <div className="px-2 py-1 text-[11px] text-muted-foreground">תרגם ל…</div>
            {LANGS.map((l) => (
              <button key={l.en} role="menuitem" type="button" onClick={() => { void tr.run(l); }} className="flex min-h-9 w-full items-center rounded-md px-2 text-sm hover:bg-accent">{l.label}</button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function TranslationView({ tr, markdown }: { tr: Tr; markdown: boolean }) {
  const t = tr.state;
  if (!t) return null;
  return (
    <div className="mt-2 border-t border-current/20 pt-2" dir="auto">
      <div className="mb-1 flex items-center gap-2 text-[11px] opacity-70">
        <Languages className="size-3" /> תרגום ל{t.lang}{t.loading ? "…" : ""}
        <button type="button" onClick={tr.close} className="ms-auto underline">הסתר</button>
      </div>
      {t.error ? <span className="text-sm text-destructive">{t.error}</span>
        : t.text ? (markdown ? <Markdown>{t.text}</Markdown> : <div className="whitespace-pre-wrap">{t.text}</div>)
        : <span className="animate-pulse text-sm opacity-70">מתרגם…</span>}
    </div>
  );
}

/** Small "two squares" copy button for a message. */
function SpeakButton({ text }: { text: string }) {
  const [on, setOn] = useState(false);
  useEffect(() => () => { if (on) stopSpeaking(); }, [on]);
  return (
    <button type="button" aria-label={on ? "עצור הקראה" : "הקרא בקול"} title={on ? "עצור הקראה" : "הקרא בקול"}
      onClick={() => { if (on) { stopSpeaking(); setOn(false); } else { setOn(true); speak(text, () => setOn(false)); } }}
      className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-black/10 hover:text-foreground dark:hover:bg-white/10">
      {on ? <VolumeX className="size-3.5" /> : <Volume2 className="size-3.5" />}
    </button>
  );
}

export function CopyButton({ text, className }: { text: string; className?: string }) {
  const [done, setDone] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); }
    catch {
      const ta = document.createElement("textarea");
      ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); } catch { /* ignore */ }
      ta.remove();
    }
    setDone(true);
    setTimeout(() => setDone(false), 1500);
  };
  return (
    <button type="button" onClick={() => { void copy(); }} aria-label={done ? "הועתק" : "העתק הודעה"} title={done ? "הועתק" : "העתק"}
      className={cn("grid size-7 place-items-center rounded-md hover:bg-black/10 dark:hover:bg-white/10", className)}>
      {done ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
    </button>
  );
}

/** In-place editor for a message (replaces the bubble while editing). */
function InlineEdit({ role, initial, canResend, onCancel, onSave }: {
  role: "user" | "assistant" | "system";
  initial: string;
  canResend: boolean;
  onCancel: () => void;
  onSave: (text: string, resend: boolean) => void;
}) {
  const [v, setV] = useState(initial);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { const el = ref.current; if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }, []);
  const btn = "min-h-11 rounded-lg px-4 text-sm hover:bg-accent";
  return (
    <div className={cn("flex w-full max-w-[95%] flex-col gap-2 rounded-2xl border border-primary bg-card p-2 md:max-w-[80%]", role === "user" ? "items-start" : "items-end self-end")}>
      <textarea
        ref={ref}
        value={v}
        onChange={(e) => setV(e.target.value)}
        rows={Math.min(14, Math.max(3, v.split("\n").length + 1))}
        dir="auto"
        aria-label="עריכת ההודעה"
        onKeyDown={(e) => {
          if (e.key === "Escape") { e.preventDefault(); onCancel(); }
          if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); onSave(v, canResend); }
        }}
        className="w-full resize-y rounded-lg bg-background px-3 py-2 text-base outline-none focus:ring-1 focus:ring-ring"
      />
      <div className="flex flex-wrap gap-1">
        {canResend && <button type="button" onClick={() => onSave(v, true)} className={cn(btn, "bg-primary font-medium text-primary-foreground hover:bg-primary/90")}>שמור ושלח מחדש</button>}
        <button type="button" onClick={() => onSave(v, false)} className={cn(btn, "border border-border")}>שמור</button>
        <button type="button" onClick={onCancel} className={btn}>ביטול</button>
      </div>
      <p className="px-1 text-xs text-muted-foreground">
        {canResend
          ? "\"שמור ושלח מחדש\" מוחק את התשובות שאחרי ההודעה הזו ושולח אותה שוב, וכך חוסך טוקנים. \"שמור\" משנה רק את הטקסט."
          : "השינוי נשמר בשיחה. גם תשובות קצרות יותר חוסכות טוקנים בהמשך השיחה."}
      </p>
    </div>
  );
}

function Bubble({ m, onRetry, onEdit, openClaw = false }: { m: CostedMessage; onRetry: () => void; onEdit?: (() => void) | undefined; openClaw?: boolean }) {
  const isOpenClaw = m.role === "assistant" && (m.model?.startsWith("openclaw:") ?? openClaw);
  const answer = isOpenClaw ? splitThinking(m.content).answer : m.content;
  const tr = useTranslation(m.role === "user" ? m.content.split("\n").filter((l) => !l.startsWith("📄 ")).join("\n").trim() || m.content : answer);
  if (m.error)
    return (
      <div role="alert" className="flex w-fit max-w-full flex-wrap items-center gap-2 rounded-lg border border-destructive/40 bg-error-soft px-3 py-1 text-destructive">
        <AlertCircle className="size-5 shrink-0" />
        <span>{m.error}</span>
        <button onClick={onRetry} className="flex min-h-11 items-center gap-1 px-2 font-medium underline">
          <RefreshCw className="size-4" /> נסה שוב
        </button>
      </div>
    );
  if (m.role === "user")
    return (
      <div className="flex flex-col items-start gap-1">
        <div className="max-w-[85%] rounded-2xl bg-user-bubble px-4 py-3 text-user-bubble-foreground md:max-w-[70%]">
          {m.content}
          <TranslationView tr={tr} markdown={false} />
          {m.content.trim() && (
            <div className="-mb-1 mt-1 flex">
              <CopyButton text={m.content.split("\n").filter((l) => !l.startsWith("📄 ")).join("\n").trim() || m.content} className="opacity-60 hover:opacity-100" />
              <TranslateButton tr={tr} className="opacity-60 hover:opacity-100" />
            </div>
          )}
        </div>
        {m.createdAt != null && <div className="px-2 text-[11px] text-muted-foreground" title={new Date(m.createdAt).toLocaleString("he-IL")}>{fmtWhen(m.createdAt)}</div>}
        {m.attachments?.map((a) => (
          <span key={a.id} className="flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs text-muted-foreground"><FileText className="size-3" />{a.name}</span>
        ))}
        {onEdit && <button onClick={onEdit} className="min-h-11 px-2 text-xs text-muted-foreground hover:underline">עריכה</button>}
      </div>
    );
  return (
    <div className="flex flex-col items-end gap-1">
      <div className="max-w-[92%] rounded-2xl bg-muted px-4 py-3 md:max-w-[75%]">
        {m.author && <div className="mb-1 text-sm text-muted-foreground">{m.author}</div>}
        {m.content && (isOpenClaw ? <ThinkingMessage content={m.content} /> : <Markdown>{m.content}</Markdown>)}
        <TranslationView tr={tr} markdown />
        {m.images && m.images.length > 0 && (
          <div className={cn("grid gap-2", m.images.length > 1 && "sm:grid-cols-2", m.content && "mt-2")}>
            {m.images.map((src) => (
              <a key={src} href={src} target="_blank" rel="noopener" className="block overflow-hidden rounded-xl">
                <img src={src} alt="תמונה שנוצרה" loading="lazy" className="max-h-[480px] w-full rounded-xl object-contain" />
              </a>
            ))}
          </div>
        )}
        {m.content.trim() && (
          <div className="-mb-1 mt-1 flex">
            <CopyButton text={answer} className="text-muted-foreground hover:text-foreground" />
            <SpeakButton text={answer} />
            <TranslateButton tr={tr} className="text-muted-foreground hover:text-foreground" />
            {onEdit && (
              <button type="button" onClick={onEdit} aria-label="ערוך תשובה" title="ערוך" className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-black/10 hover:text-foreground dark:hover:bg-white/10">
                <Pencil className="size-3.5" />
              </button>
            )}
          </div>
        )}
      </div>
      {(m.createdAt != null || m.cost != null || m.tokensOut != null) && (
        <div className="px-2 text-[11px] text-muted-foreground" title={m.tokensOut != null ? `טוקנים: ${(m.tokensIn ?? 0).toLocaleString()} נכנסו · ${(m.tokensOut ?? 0).toLocaleString()} יצאו` : (m.createdAt != null ? new Date(m.createdAt).toLocaleString("he-IL") : undefined)}>
          {m.createdAt != null && <span>{fmtWhen(m.createdAt)}</span>}
          {m.createdAt != null && (m.cost != null || m.tokensOut != null) && " · "}
          {m.cost != null && <bdi dir="ltr">{fmtCost(m.cost)}</bdi>}
          {m.cost != null && m.tokensOut != null && " · "}
          {m.tokensOut != null && <>{((m.tokensIn ?? 0) + m.tokensOut).toLocaleString()} טוקנים</>}
        </div>
      )}
    </div>
  );
}

export function ChatView({ title, initialMessages = [], initialModel, useStoredModel, placeholder = "כתוב הודעה...", empty, workspaceId, chatId, localChatId, onLocalChatCreated, headerActions, notificationDraft, topSlot, greeting, suggestions, compactHeader }: {
  topSlot?: ReactNode | undefined; // shown between the header and the messages (e.g. Hermes shortcut chips)
  greeting?: ReactNode | undefined; // empty chat: centered greeting
  suggestions?: string[] | undefined; // empty chat: tap fills the text box (never sends)
  compactHeader?: boolean | undefined; // phone: hide the theme toggle in the chat header (it stays in settings)
  title: ReactNode; initialMessages?: Message[]; initialModel: string; useStoredModel?: boolean; placeholder?: string; empty?: ReactNode;
  workspaceId?: string | undefined; chatId?: string | undefined;
  /** Regular chat id in localStorage "michael-ai-chats-v2". Omit to create a new chat on first send. */
  localChatId?: string | undefined;
  /** Called once when the first send creates the local chat. */
  onLocalChatCreated?: ((id: string) => void) | undefined;
  /** Extra header actions (e.g. "new chat" on agent pages). */
  headerActions?: ReactNode;
  notificationDraft?: string | undefined;
}) {
  const takeover = useBrowserTakeover();
  const [messages, setMessages] = useState<CostedMessage[]>(initialMessages);
  const [reminderDrafts, setReminderDrafts] = useState<Record<number, ReminderDraft>>({});
  const [callDrafts, setCallDrafts] = useState<Record<number, string>>({});
  const [model, setModelState] = useState(initialModel);
  const [text, setText] = useState("");
  const [pending, setPending] = useState<Attachment[]>([]);
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [dragging, setDragging] = useState(false);
  // "/" prompt templates: typing "/" (alone, or "/word") opens the list
  const prompts = usePrompts();
  const taRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!notificationDraft) return;
    setText(notificationDraft);
    taRef.current?.focus();
  }, [notificationDraft]);
  const [slashIdx, setSlashIdx] = useState(0);
  const dragDepth = useRef(0);
  const [thinking, setThinking] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceMode, setVoiceMode] = useState(false);
  const [voiceSpeaking, setVoiceSpeaking] = useState(false);
  const voiceSessionRef = useRef(0);
  const voiceModeRef = useRef(false);
  const voiceSendRef = useRef(false);
  const [voiceSend, setVoiceSend] = useState(false);
  const silenceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => { try { const v = localStorage.getItem("michael-ai-voice-mode") === "1"; setVoiceMode(v); voiceModeRef.current = v; } catch { /* ignore */ } }, []);
  useWakeLock(voiceMode);
  const serverSpeech = useServerSpeech();
  const fileRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const isLocal = !(workspaceId && chatId);
  const storeIdRef = useRef<string | undefined>(localChatId);
  const workspaces = useApi(getWorkspaceList, [], []);

  // Header "⋯" menu (rename / delete) for regular chats
  const [localId, setLocalId] = useState<string | undefined>(localChatId);
  const [menuOpen, setMenuOpen] = useState(false);
  const localChats = useLocalChats();
  const liveTitle = isLocal && localId ? localChats.find((c) => c.id === localId)?.title : undefined;
  useEffect(() => { storeIdRef.current = localChatId; setLocalId(localChatId); }, [localChatId]);
  useEffect(() => { if (storeIdRef.current !== localId) setLocalId(storeIdRef.current); }, [messages, localId]);

  // If this chat is deleted (from the sidebar or the header menu), clear the screen right away
  const navigate = useNavigate();
  const existedRef = useRef(false);
  useEffect(() => {
    if (!isLocal || !localId) return;
    if (localChats.some((c) => c.id === localId)) { existedRef.current = true; return; }
    if (!existedRef.current) return;
    existedRef.current = false;
    abortRef.current?.abort();
    storeIdRef.current = undefined;
    setLocalId(undefined);
    setMessages([]);
    setText("");
    void navigate({ to: "/" });
  }, [localChats, localId, isLocal]);

  // legacy selectModel(): persist choice under "michael-ai-model"
  const setModel = (m: string) => { setModelState(m); setStoredModel(m); };

  // 🎨 button: one click switches to the image model, another click switches back
  const prevModelRef = useRef<string | null>(null);
  const toggleImageMode = () => {
    if (isImageModelId(model)) {
      const back = prevModelRef.current && !isImageModelId(prevModelRef.current) ? prevModelRef.current : initialModel;
      setModel(back);
    } else {
      prevModelRef.current = model;
      setModel(DEFAULT_IMAGE_MODEL);
      toast("🎨 מצב תמונה — תאר מה לצייר");
    }
  };

  useEffect(() => { setMessages(initialMessages); }, [initialMessages]);
  useEffect(() => { endRef.current?.scrollIntoView({ block: "end" }); }, [messages, thinking]);
  // legacy loadModels(): stored model, falling back to server defaultModel when not in the list
  // (OpenRouter model ids picked from the full list are kept — the server accepts them)
  useEffect(() => {
    if (!useStoredModel) return;
    const stored = getStoredModel();
    setModelState(stored);
    getModels().then((d) => {
      if (d.models.length && !d.models.some((m) => m.id === stored) && !OPENROUTER_ID.test(stored)) {
        const next = d.defaultModel || d.models[0]?.id;
        if (next) { setModelState(next); setStoredModel(next); }
      }
    }).catch(() => {});
  }, [useStoredModel]);

  const mention = text.match(/@(\S*)$/)?.[1];
  const mentionList = mention !== undefined ? workspaces.filter((w) => w.name.toLowerCase().startsWith(mention.toLowerCase())) : [];

  const [streaming, setStreaming] = useState("");
  const [uploading, setUploading] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  /** Legacy message objects (no UI-only fields, no error boxes). */
  const toLegacy = (list: CostedMessage[]): LegacyMessage[] =>
    list.filter((m) => !m.error).map((m) => ({
      role: m.role, content: m.content,
      ...(m.attachments ? { attachments: m.attachments as NonNullable<LegacyMessage["attachments"]> } : {}),
      ...(m.createdAt ? { createdAt: m.createdAt } : {}),
      ...(m.model ? { model: m.model } : {}),
      ...(m.cost != null ? { cost: m.cost } : {}),
      ...(m.tokensIn != null ? { tokensIn: m.tokensIn } : {}),
      ...(m.tokensOut != null ? { tokensOut: m.tokensOut } : {}),
      ...(m.images?.length ? { images: m.images } : {}),
    }));

  const persist = (list: CostedMessage[]) => {
    if (!isLocal) return;
    const id = storeIdRef.current;
    const existing = id ? getLocalChat(id) : undefined;
    const chat = existing ?? createLocalChat();
    storeIdRef.current = chat.id;
    if (!existing) onLocalChatCreated?.(chat.id);
    const firstUser = list.find((m) => m.role === "user");
    const names = firstUser?.attachments?.map((a) => a.name).join(", ") ?? "";
    const titleText = firstUser ? firstUser.content.split("\n").filter((l) => !l.startsWith("📄 ")).join(" ") || names : "";
    saveLocalChat({ ...chat, title: firstUser ? autoTitle(chat.title, titleText) : chat.title, messages: toLegacy(list) });
  };

  // Agent mode: any regular OpenRouter model runs through OpenClaw and gets its tools + cloud browser.
  const [agentMode, setAgentMode] = useState(false);
  useEffect(() => {
    try { setAgentMode(localStorage.getItem(AGENT_MODE_KEY) === "1"); } catch { /* ignore */ }
  }, []);
  const toggleAgentMode = () => {
    setAgentMode((v) => {
      try { localStorage.setItem(AGENT_MODE_KEY, v ? "0" : "1"); } catch { /* ignore */ }
      if (!v) toast("מצב סוכן פעיל — המודל יעבוד דרך OpenClaw עם דפדפן");
      return !v;
    });
  };
  const imageModel = useMemo(() => isLocal && isImageModelId(model), [isLocal, model]);
  const totalCost = messages.reduce((s, m) => s + (typeof m.cost === "number" ? m.cost : 0), 0);
  const agentCapable = isLocal && OPENROUTER_ID.test(model);
  const effectiveModel = agentCapable && agentMode ? `openclaw:openrouter/${model}` : model;
  const liveAgent = liveAgentForModel(effectiveModel);

  const respond = async (history: CostedMessage[], attachmentIds: string[]) => {
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const activeId = isLocal ? storeIdRef.current : undefined;
    if (activeId) setChatActive(activeId, true);
    setThinking(true); setStreaming("");
    const last = history.at(-1)?.content ?? "";
    let usage: ChatUsage | null = null;
    try {
      // Image models: generate pictures instead of streaming text
      if (imageModel) {
        const r = await generateImage({ model, prompt: last.split("\n").filter((l) => !l.startsWith("📄 ")).join("\n").trim() }, ctrl.signal);
        if (!r.images.length) throw new ApiError(r.text ? `לא נוצרה תמונה: ${r.text}` : "המודל לא החזיר תמונה. נסה תיאור אחר או מודל אחר.");
        setMessages((p) => {
          const next: CostedMessage[] = [...p, {
            role: "assistant", content: r.text, images: r.images, createdAt: Date.now(), model,
            ...(r.cost != null ? { cost: r.cost } : {}),
          }];
          persist(next);
          return next;
        });
        return;
      }
      // Same body as legacy sendMessage(): { messages: chat.messages, model, workspaceId, chatId, attachmentIds }
      const answer = !isLocal
        ? await workspaceReply(workspaceId!, chatId!, { content: last, model, attachmentIds }, ctrl.signal)
        : await streamChat(
            { messages: toLegacy(history), model: effectiveModel, workspaceId: null, chatId: storeIdRef.current ?? null, attachmentIds },
            setStreaming, ctrl.signal, (u) => { usage = u; });
      const u = usage as ChatUsage | null;
      const costFields = u
        ? { ...(u.cost != null ? { cost: u.cost } : {}), tokensIn: u.tokensIn, tokensOut: u.tokensOut }
        : {};
      setMessages((p) => {
        const next: CostedMessage[] = [...p, { role: "assistant", content: answer, createdAt: Date.now(), model: effectiveModel, ...costFields }];
        if (answer.trim()) persist(next);
        return next;
      });
      if (voiceModeRef.current && answer.trim()) speakVoiceReplyRef.current(answer, effectiveModel);
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 0)) {
        setMessages((p) => [...p, { role: "assistant", content: "", error: e instanceof Error ? e.message : "אירעה שגיאה" }]);
      }
    } finally {
      setThinking(false); setStreaming(""); abortRef.current = null;
      if (activeId) setChatActive(activeId, false);
    }
  };
  // ---------- Voice input (browser speech recognition, Hebrew) ----------
  // Android Chrome returns cumulative results in continuous mode (every word twice), so on Android we
  // record short one-shot sessions and restart them while the mic is on. Text of finished sessions is
  // added to baseTextRef, so nothing is ever appended twice.
  const recRef = useRef<SpeechRec | null>(null);
  const baseTextRef = useRef("");
  const wantRef = useRef(false);
  const toggleMic = () => {
    serverSpeech.stop();
    stopSpeaking();
    setVoiceSpeaking(false);
    if (listening) { wantRef.current = false; recRef.current?.stop(); return; }
    if (thinking || uploading) return;
    const Ctor = getSpeechRecognition();
    if (!Ctor) { toast.error("הדפדפן לא תומך בהקלטה קולית. נסה Chrome או Edge."); return; }
    const isAndroid = /Android/i.test(navigator.userAgent);
    baseTextRef.current = text.trim() ? text.replace(/\s*$/, " ") : "";
    wantRef.current = true;
    let emptyRuns = 0;
    const startOne = () => {
      const rec = new Ctor();
      rec.lang = "he-IL";
      rec.continuous = !isAndroid;
      rec.interimResults = true;
      let session = "";
      rec.onresult = (e) => {
        let s = "";
        for (let i = 0; i < e.results.length; i++) s += e.results[i]?.[0].transcript ?? "";
        session = s.trim();
        setText(baseTextRef.current + session);
        if (voiceModeRef.current && session) serverSpeech.stop();
        if (voiceModeRef.current && session) {
          if (silenceRef.current) clearTimeout(silenceRef.current);
          silenceRef.current = setTimeout(() => { voiceSendRef.current = true; wantRef.current = false; recRef.current?.stop(); }, 1500);
        }
      };
      rec.onerror = (e) => {
        if (e.error === "not-allowed" || e.error === "service-not-allowed") { wantRef.current = false; toast.error("אין הרשאה למיקרופון. אשר גישה למיקרופון בדפדפן."); }
        else if (e.error !== "no-speech" && e.error !== "aborted") { wantRef.current = false; toast.error("ההקלטה נכשלה. נסה שוב."); }
      };
      rec.onend = () => {
        if (session) { baseTextRef.current += session + " "; emptyRuns = 0; } else emptyRuns++;
        if (wantRef.current && emptyRuns < 2) { try { startOne(); return; } catch { /* fall through */ } }
        wantRef.current = false; setListening(false); recRef.current = null;
        if (silenceRef.current) { clearTimeout(silenceRef.current); silenceRef.current = null; }
        if (voiceSendRef.current) { voiceSendRef.current = false; setVoiceSend(true); }
      };
      recRef.current = rec;
      rec.start();
    };
    try { startOne(); setListening(true); } catch { wantRef.current = false; toast.error("לא ניתן להתחיל הקלטה"); }
  };
  useEffect(() => () => {
    voiceSessionRef.current++;
    voiceModeRef.current = false;
    wantRef.current = false;
    voiceSendRef.current = false;
    if (silenceRef.current) clearTimeout(silenceRef.current);
    if (recRef.current) { recRef.current.onend = null; recRef.current.stop(); }
    serverSpeech.stop();
    stopSpeaking();
  }, []);
  // Voice mode: send after a pause, read the reply aloud, then listen again.
  const awaitingVoiceReply = useRef(false);
  const toggleMicRef = useRef(toggleMic);
  toggleMicRef.current = toggleMic;
  useEffect(() => {
    if (!voiceSend || listening) return;
    setVoiceSend(false);
    if (voiceModeRef.current && text.trim() && !thinking && !uploading) { awaitingVoiceReply.current = true; send(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voiceSend, listening]);
  /** Voice call only: read the final, complete reply with server TTS, then listen again. */
  const speakVoiceReply = (answer: string, replyModel: string) => {
    awaitingVoiceReply.current = false;
    if (!voiceModeRef.current) return;
    const spoken = replyModel.startsWith("openclaw:") ? splitThinking(answer).answer : answer;
    if (!spoken.trim()) return;
    const session = voiceSessionRef.current;
    setVoiceSpeaking(true);
    void serverSpeech.speak(spoken).then(() => {
      if (session !== voiceSessionRef.current) return;
      setVoiceSpeaking(false);
      if (voiceModeRef.current) toggleMicRef.current();
    });
  };
  const speakVoiceReplyRef = useRef(speakVoiceReply);
  speakVoiceReplyRef.current = speakVoiceReply;
  const toggleVoiceMode = () => {
    const v = !voiceMode;
    voiceSessionRef.current++;
    setVoiceMode(v); voiceModeRef.current = v;
    try { localStorage.setItem("michael-ai-voice-mode", v ? "1" : "0"); } catch { /* ignore */ }
    if (!v) {
      awaitingVoiceReply.current = false;
      voiceSendRef.current = false;
      setVoiceSend(false);
      if (silenceRef.current) { clearTimeout(silenceRef.current); silenceRef.current = null; }
      setVoiceSpeaking(false);
      serverSpeech.stop();
      stopSpeaking();
      wantRef.current = false;
      recRef.current?.stop();
    }
    else { serverSpeech.unlock(); toast("מצב שיחה קולית: דבר, והרמס יענה בקול"); if (!listening) toggleMic(); }
  };

  // Camera: take a photo, attach it and send with the chosen question
  const [camera, setCamera] = useState(false);
  const [autoSend, setAutoSend] = useState(false);
  const onCapture = async (file: File, prompt: string) => {
    setCamera(false);
    if (!prompt) { await onFiles([file]); toast.success("התמונה צורפה. כתוב הודעה ושלח"); return; }
    setText(prompt);
    await onFiles([file]);
    setAutoSend(true);
  };
  useEffect(() => {
    if (!autoSend || uploading) return;
    setAutoSend(false);
    if (pending.length && !thinking) send();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoSend, uploading, pending]);

  const send = () => {
    if (listening) { wantRef.current = false; recRef.current?.stop(); }
    const t = text.trim();
    if ((!t && !pending.length) || thinking || uploading) return;
    // legacy displayText: "📄 name" lines followed by the text
    const content = [...pending.map((a) => "📄 " + a.name), t].filter(Boolean).join("\n");
    const userMsg: Message = { role: "user", content, attachments: pending, createdAt: Date.now(), model: effectiveModel };
    const next = [...messages, userMsg];
    setMessages(next);
    persist(next);
    setText(""); setPending([]);
    const reminder = isLocal && effectiveModel === HERMES_MODEL && pending.length === 0 ? parseReminder(t) : null;
    if (reminder) {
      setReminderDrafts((drafts) => ({ ...drafts, [next.length - 1]: reminder }));
      return;
    }
    // "מאיה, תתקשרי ל..." opens a card. The message itself never dials: the owner approves number and purpose with a click.
    if (isLocal && effectiveModel === HERMES_MODEL && pending.length === 0 && !isMockMode() && looksLikeCallRequest(t)) {
      setCallDrafts((drafts) => ({ ...drafts, [next.length - 1]: t }));
      return;
    }
    const listReply = isLocal && model === HERMES_MODEL && pending.length === 0 ? applyListCommand(parseListCommand(t)) : null;
    if (listReply) {
      const withAnswer = [...next, { role: "assistant" as const, content: listReply, createdAt: Date.now(), model: HERMES_MODEL }];
      setMessages(withAnswer);
      persist(withAnswer);
      if (voiceModeRef.current) speakVoiceReplyRef.current(listReply, HERMES_MODEL);
      return;
    }
    void respond(next, pending.map((a) => a.id));
  };
  const dropReminder = (i: number) => setReminderDrafts((drafts) => { const next = { ...drafts }; delete next[i]; return next; });
  /** The way out of the card: the original message goes to Hermes like any other. */
  const dropCall = (i: number) => setCallDrafts((drafts) => { const next = { ...drafts }; delete next[i]; return next; });
  const addNote = (text: string) => setMessages((p) => { const next: CostedMessage[] = [...p, { role: "assistant", content: text, createdAt: Date.now(), model: HERMES_MODEL }]; persist(next); return next; });
  const sendReminderToHermes = (i: number) => {
    const m = messages[i];
    if (!m) return;
    if (thinking) { toast.error("Hermes עדיין עונה. נסה שוב כשיסיים."); return; }
    dropReminder(i); dropCall(i);
    const history: CostedMessage[] = i === messages.length - 1 ? messages : [...messages, { ...m, createdAt: Date.now() }];
    if (history !== messages) { setMessages(history); persist(history); }
    void respond(history, []);
  };
  /** A server-confirmed reminder replaces its card with a message that stays in the chat. */
  const keepReminder = (i: number, text: string) => {
    dropReminder(i);
    addNote(text);
  };
  const retry = (i: number) => {
    if (thinking) return;
    const history = messages.filter((_, j) => j !== i).slice(0, i);
    setMessages(history);
    const lastUser = [...history].reverse().find((m) => m.role === "user");
    void respond(history, lastUser?.attachments?.map((a) => a.id) ?? []);
  };
  const stop = () => { abortRef.current?.abort(); };
  const [progress, setProgress] = useState<{ key: string; name: string; p: number }[]>([]);
  const uploadCtrls = useRef(new Map<string, AbortController>());
  const cancelUpload = (key: string) => { uploadCtrls.current.get(key)?.abort(); };
  const onFiles = async (picked: File[]) => {
    setUploading(true);
    try {
      // archives: extract in the browser; text files become one .txt, documents upload as-is
      const files: File[] = [];
      for (const f of picked) {
        if (!isArchive(f.name)) { files.push(f); continue; }
        const id = toast.loading(`מחלץ את ${f.name}…`);
        try {
          const ex = await extractArchive(f);
          const r = archiveToText(f.name, ex);
          if (r.count) files.push(new File([r.content], f.name.replace(/\.[^.]+$/, "") + "-contents.txt", { type: "text/plain" }));
          for (const d of ex) if (/\.(pdf|docx|xlsx)$/i.test(d.path)) files.push(new File([d.data as BlobPart], d.path.split("/").pop()!));
          toast.success(`חולצו ${ex.length} קבצים מ-${f.name}`, { id });
        } catch (e) { toast.error(e instanceof Error ? e.message : "החילוץ נכשל", { id }); }
      }
      for (const original of files) {
        if (original.type.startsWith("image/") && !isLocal) { toast.error("תמונות נתמכות רק בשיחות רגילות"); continue; }
        const f = await shrinkImage(original);
        // legacy chatFileInput change: 20 MB limit
        if (f.size > MAX_UPLOAD_BYTES) { toast.error(f.name + " גדול מ-20 MB"); continue; }
        const key = crypto.randomUUID();
        const ctrl = new AbortController();
        uploadCtrls.current.set(key, ctrl);
        setProgress((p) => [...p, { key, name: f.name, p: 0 }]);
        try {
          const att = await uploadChatAttachment(f, (v) => setProgress((p) => p.map((x) => (x.key === key ? { ...x, p: v } : x))), ctrl.signal);
          // keep the server attachment object as-is (legacy stores result.attachment)
          setPending((p) => [...p, { ...att, name: att.name || f.name }]);
          if (f.type.startsWith("image/")) { const url = URL.createObjectURL(f); setPreviews((p) => ({ ...p, [att.id]: url })); }
        } catch (e) {
          if (!(e instanceof ApiError && e.status === 0)) toast.error(e instanceof Error ? e.message : "העלאה נכשלה");
        } finally {
          uploadCtrls.current.delete(key);
          setProgress((p) => p.filter((x) => x.key !== key));
        }
      }
    } finally { setUploading(false); }
  };

  const slashQuery = /^\/(\S*)$/.exec(text)?.[1];
  const slashList: PromptTemplate[] = slashQuery === undefined ? [] : prompts.filter((p) => p.name.toLowerCase().includes(slashQuery.toLowerCase())).slice(0, 8);
  useEffect(() => { setSlashIdx(0); }, [slashQuery]);
  const applyPrompt = (p: PromptTemplate) => {
    setText(p.text);
    setTimeout(() => { const el = taRef.current; if (el) { el.focus(); el.setSelectionRange(p.text.length, p.text.length); } }, 0);
  };
  // In-place message editing (regular chats)
  const [editIdx, setEditIdx] = useState<number | null>(null);
  const saveEdit = (i: number, newText: string, resend: boolean) => {
    const old = messages[i];
    if (!old) { setEditIdx(null); return; }
    const keepLines = old.role === "user" ? old.content.split("\n").filter((l) => l.startsWith("📄 ")) : [];
    const body = newText.trim();
    if (!body && !keepLines.length) { toast.error("ההודעה ריקה"); return; }
    const content = [...keepLines, body].filter(Boolean).join("\n");
    setEditIdx(null);
    if (resend && old.role === "user" && !thinking) {
      const history: CostedMessage[] = [...messages.slice(0, i), { ...old, content, createdAt: Date.now() }];
      setMessages(history);
      persist(history);
      void respond(history, old.attachments?.map((a) => a.id) ?? []);
    } else {
      const next = messages.map((m, j) => (j === i ? { ...m, content } : m));
      setMessages(next);
      persist(next);
      toast("ההודעה עודכנה");
    }
  };
  // Paste (Ctrl+V) screenshots/files into the message box
  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(e.clipboardData?.files ?? []);
    if (!files.length) return;
    e.preventDefault();
    if (thinking || uploading) return;
    const stamp = new Date().toTimeString().slice(0, 8).replace(/:/g, "");
    void onFiles(files.map((f, i) => (f.type.startsWith("image/") && (!f.name || /^image\.\w+$/i.test(f.name))
      ? new File([f], `screenshot-${stamp}${files.length > 1 ? "-" + (i + 1) : ""}.${f.type.split("/")[1]?.replace("jpeg", "jpg") || "png"}`, { type: f.type })
      : f)));
  };
  // Drag & drop files onto the chat
  const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes("Files");
  const dropProps = {
    onDragEnter: (e: DragEvent) => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth.current++; setDragging(true); },
    onDragOver: (e: DragEvent) => { if (hasFiles(e)) e.preventDefault(); },
    onDragLeave: (e: DragEvent) => { if (!hasFiles(e)) return; dragDepth.current = Math.max(0, dragDepth.current - 1); if (dragDepth.current === 0) setDragging(false); },
    onDrop: (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth.current = 0;
      setDragging(false);
      if (thinking || uploading) return;
      void onFiles(Array.from(e.dataTransfer.files));
    },
  };

  return (
    <>
      {camera && <CameraSheet onClose={() => setCamera(false)} onCapture={(f, p) => { void onCapture(f, p); }} />}
      <PageHeader themeOnMobile={!compactHeader} title={<span className="block max-w-[38vw] truncate sm:max-w-md" title={typeof (liveTitle ?? title) === "string" ? String(liveTitle ?? title) : undefined}>{liveTitle ?? title}</span>}>
        <div className="flex items-center gap-1">
          {liveAgent && <Button variant="ghost" size="icon" className="size-11 shrink-0" aria-label="פתח חלונית השתלטות" title="השתלטות על הדפדפן" onClick={() => takeover.open(liveAgent, () => { taRef.current?.focus(); })}><MonitorPlay /></Button>}
          <ModelSelector value={model} onChange={setModel} openClawOnly={initialModel.startsWith("openclaw:")} />
          {headerActions}
          {isLocal && localId && (
            <ChatActions id={localId} title={liveTitle ?? "שיחה"} open={menuOpen} onOpenChange={setMenuOpen} />
          )}
        </div>
      </PageHeader>
      {topSlot}
      <div {...dropProps} className={cn("relative flex-1 overflow-y-auto overflow-x-hidden", dragging && "ring-2 ring-inset ring-primary")}>
        {dragging && (
          <div className="pointer-events-none sticky top-0 z-10 flex h-0 justify-center">
            <div className="mt-4 rounded-xl bg-primary px-4 py-2 text-sm font-medium text-primary-foreground shadow-lg">שחרר כדי לצרף את הקובץ</div>
          </div>
        )}
        <div className="mx-auto flex max-w-3xl flex-col gap-5 px-3 py-6 md:px-6">
          {messages.length === 0 && (empty ?? ((greeting || suggestions?.length) ? (
            <div className="flex min-h-[45dvh] flex-col items-center justify-center gap-3 px-2">
              {greeting && <p className="text-center text-xl font-medium">{greeting}</p>}
              {suggestions?.length ? <div className="flex w-full max-w-md flex-col gap-2">
                {suggestions.map((sg) => (
                  <button key={sg} type="button" onClick={() => { setText(sg); taRef.current?.focus(); }}
                    className="min-h-11 rounded-xl border border-border px-4 py-2.5 text-start text-sm text-muted-foreground hover:bg-accent">{sg}</button>
                ))}
              </div> : null}
            </div>
          ) : null))}
          {messages.map((m, i) => editIdx === i ? (
            <InlineEdit
              key={i}
              role={m.role}
              initial={m.role === "user" ? m.content.split("\n").filter((l) => !l.startsWith("📄 ")).join("\n") : m.content}
              canResend={m.role === "user" && !thinking}
              onCancel={() => setEditIdx(null)}
              onSave={(t, resend) => saveEdit(i, t, resend)}
            />
          ) : (
            <div key={i} className="min-w-0 space-y-3">
            <Bubble
              m={m}
              openClaw={effectiveModel.startsWith("openclaw:")}
              onRetry={() => retry(i)}
              onEdit={!thinking && !m.error && (isLocal || m.role === "user")
                ? () => { if (isLocal) setEditIdx(i); else { setText(m.content); setMessages((p) => p.slice(0, i)); } }
                : undefined}
            />
            {reminderDrafts[i] && <HermesReminderCard draft={reminderDrafts[i]} onCancel={() => dropReminder(i)} onSendToHermes={() => sendReminderToHermes(i)} onSaved={(text) => keepReminder(i, text)} />}
            {callDrafts[i] && <CallCard text={callDrafts[i]} onClose={() => dropCall(i)} onSendToHermes={() => sendReminderToHermes(i)} onNote={addNote} />}
            </div>
          ))}
          {thinking && (
            <div className="flex justify-end">{streaming ? <div className="min-w-0 max-w-[92%] rounded-2xl bg-muted px-4 py-3 md:max-w-[75%]">{effectiveModel.startsWith("openclaw:") ? <ThinkingMessage content={streaming} streaming /> : <Markdown>{streaming}</Markdown>}</div> : <div className="rounded-2xl bg-muted px-4 py-3 text-sm text-muted-foreground motion-safe:animate-pulse">חושב...</div>}</div>
          )}
          <div ref={endRef} />
        </div>
      </div>
      <div {...dropProps} className={cn("shrink-0 border-t border-border px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:px-6", dragging && "bg-accent/50")}>
        <div className="mx-auto max-w-3xl">
          {(pending.length > 0 || progress.length > 0) && (
            <div className="mb-2 flex flex-wrap gap-2">
              {pending.map((a) => (
                <span key={a.id} className="flex items-center gap-1 rounded-lg border border-border bg-muted ps-3 text-sm">
                  {previews[a.id] ? <img src={previews[a.id]} alt="" className="size-8 rounded object-cover" /> : <FileText className="size-4" />} {a.name}
                  <button aria-label={`הסר ${a.name}`} onClick={() => setPending((p) => p.filter((x) => x.id !== a.id))} className="grid size-11 place-items-center"><X className="size-4" /></button>
                </span>
              ))}
              {progress.map((u) => (
                <span key={u.key} className="relative flex items-center gap-1 overflow-hidden rounded-lg border border-border bg-muted ps-3 text-sm">
                  <span aria-hidden className="absolute inset-y-0 right-0 bg-accent transition-all" style={{ width: `${Math.round(u.p * 100)}%` }} />
                  <span className="relative flex items-center gap-1"><FileText className="size-4" /> {u.name} · {Math.round(u.p * 100)}%</span>
                  <button aria-label={`בטל העלאה של ${u.name}`} onClick={() => cancelUpload(u.key)} className="relative grid size-11 place-items-center"><X className="size-4" /></button>
                </span>
              ))}
            </div>
          )}
          {voiceMode && <VoiceAvatar phase={thinking ? "thinking" : voiceSpeaking ? "speaking" : listening ? "listening" : "ready"} />}
          <div className="relative flex flex-col rounded-[22px] border border-input bg-background p-1.5">
            {slashList.length > 0 && (
              <ul role="listbox" aria-label="תבניות פרומפט" className="absolute bottom-full right-0 z-20 mb-2 max-h-64 w-72 overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-lg">
                {slashList.map((p, i) => (
                  <li key={p.id} role="option" aria-selected={i === slashIdx}>
                    <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => applyPrompt(p)}
                      className={cn("flex min-h-11 w-full flex-col items-start justify-center rounded-md px-3 text-start hover:bg-accent", i === slashIdx && "bg-accent")}>
                      <span className="text-sm font-medium">/{p.name}</span>
                      <span className="w-full truncate text-xs text-muted-foreground">{p.text.trim()}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {mentionList.length > 0 && (
              <ul className="absolute bottom-full right-0 mb-2 w-56 rounded-lg border border-border bg-popover p-1 shadow-lg">
                {mentionList.map((w) => (
                  <li key={w.id}><button onClick={() => setText(text.replace(/@\S*$/, `@${w.name} `))} className="min-h-11 w-full rounded-md px-3 text-start text-sm hover:bg-accent">@{w.name}</button></li>
                ))}
              </ul>
            )}
            <input ref={fileRef} type="file" hidden multiple accept={CHAT_ACCEPT} onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = "";
              void onFiles(files);
            }} />
            {/* Full-width text box on top */}
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              ref={taRef}
              onKeyDown={(e) => {
                if (slashList.length > 0) {
                  if (e.key === "ArrowDown") { e.preventDefault(); setSlashIdx((i) => (i + 1) % slashList.length); return; }
                  if (e.key === "ArrowUp") { e.preventDefault(); setSlashIdx((i) => (i - 1 + slashList.length) % slashList.length); return; }
                  if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); applyPrompt(slashList[slashIdx] ?? slashList[0]!); return; }
                  if (e.key === "Escape") { e.preventDefault(); setText(""); return; }
                }
                if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); }
              }}
              onPaste={onPaste}
              rows={1}
              placeholder={imageModel ? "🎨 תאר את התמונה… (למשל: חתול כתום על אדן חלון בשקיעה)" : agentCapable && agentMode ? "מצב סוכן: בקש לגלוש, לחפש או לבצע משימה…" : placeholder}
              aria-label="הודעה"
              className="max-h-48 min-h-11 w-full resize-none bg-transparent px-3 py-2.5 text-base outline-none field-sizing-content"
            />
            {/* Tools row: one + menu for attachments and modes, then mic, voice call / send */}
            <div className="flex items-center gap-1">
              <DropdownMenu dir="rtl">
                <DropdownMenuTrigger asChild>
                  <button type="button" aria-label="עוד פעולות" title="צירוף, מצלמה, תמונה ופעולות"
                    className="grid size-11 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-accent"><Plus className="size-5" /></button>
                </DropdownMenuTrigger>
                <DropdownMenuContent side="top" align="start" className="min-w-52">
                  {isLocal && <DropdownMenuItem className="min-h-11 gap-3" disabled={uploading || thinking} onSelect={() => setCamera(true)}><Camera className="size-5" />מצלמה</DropdownMenuItem>}
                  <DropdownMenuItem className="min-h-11 gap-3" disabled={uploading || thinking} onSelect={() => fileRef.current?.click()}><Paperclip className="size-5" />צרף קובץ או תמונה</DropdownMenuItem>
                  <DropdownMenuItem className="min-h-11 gap-3" onSelect={() => { setText("/"); setTimeout(() => taRef.current?.focus(), 0); }}><Zap className="size-5" />תבניות פרומפט</DropdownMenuItem>
                  {(isLocal || (agentCapable && !imageModel)) && <DropdownMenuSeparator />}
                  {isLocal && <DropdownMenuItem className="min-h-11 gap-3" onSelect={toggleImageMode}><ImageIcon className="size-5" />{imageModel ? "חזרה לצ'אט רגיל" : "צור תמונה"}</DropdownMenuItem>}
                  {agentCapable && !imageModel && <DropdownMenuItem className="min-h-11 gap-3" onSelect={toggleAgentMode}><Globe className="size-5" />{agentMode ? "כבה מצב סוכן" : "מצב סוכן (דפדפן וכלים)"}</DropdownMenuItem>}
                </DropdownMenuContent>
              </DropdownMenu>
              {imageModel && <button type="button" onClick={toggleImageMode} aria-label="כבה מצב תמונה" className="flex h-9 shrink-0 items-center gap-1 rounded-full bg-accent px-3 text-xs font-medium"><ImageIcon className="size-4" />מצב תמונה<X className="size-3.5" /></button>}
              {agentCapable && agentMode && !imageModel && <button type="button" onClick={toggleAgentMode} aria-label="כבה מצב סוכן" className="flex h-9 shrink-0 items-center gap-1 rounded-full bg-accent px-3 text-xs font-medium"><Globe className="size-4" />מצב סוכן<X className="size-3.5" /></button>}
              <div className="flex-1" />
              <button
                aria-label={listening ? "עצור הקלטה" : "הקלטה קולית"}
                title={listening ? "מקליט… לחץ לעצירה" : "דבר בעברית — הטקסט יופיע בשדה"}
                aria-pressed={listening}
                onClick={toggleMic}
                className={cn("grid size-11 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-accent", listening && "animate-pulse bg-red-100 text-red-600 dark:bg-red-950 dark:text-red-400")}
              >
                <Mic className="size-5" />
              </button>
              {(voiceMode || (!thinking && !text.trim() && !pending.length)) && (
                <VoiceCallButton onToggle={toggleVoiceMode} phase={!voiceMode ? "off" : thinking ? "thinking" : voiceSpeaking ? "speaking" : listening ? "listening" : "ready"} />
              )}
              {thinking ? (
                <button aria-label="עצור" onClick={stop} className="grid size-11 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground"><Square className="size-4" /></button>
              ) : (text.trim() || pending.length) ? (
                <button aria-label="שלח" onClick={send} className="grid size-11 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground disabled:opacity-50" disabled={uploading}><ArrowUp className="size-5" /></button>
              ) : null}
            </div>
          </div>
          <p className="mt-2 text-center text-xs text-muted-foreground">
            Michael AI יכול לטעות. בדוק מידע חשוב. {uploading ? "מעלה קובץ..." : ""}
            {totalCost > 0 && <> · עלות השיחה: <bdi dir="ltr" className="font-medium">{fmtCost(totalCost)}</bdi></>}
          </p>
        </div>
      </div>
    </>
  );
}
