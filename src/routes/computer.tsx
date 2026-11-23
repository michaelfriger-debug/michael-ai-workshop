import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useRef, useState, type MouseEvent as RMouseEvent } from "react";
import { Bot, ExternalLink, Loader2, Monitor, MousePointer2, Send, Square } from "lucide-react";
import { PageHeader } from "@/components/app/PageHeader";
import { chatTeamBot, getLiveInfo, getTeam, isMockMode, liveClose, liveFrameUrl, liveInput, type TLiveInput } from "@/lib/api";
import { mockAutopilotSteps, mockComputerBots, mockComputerReplies } from "@/mocks/computer";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/computer")({
  head: () => ({
    meta: [
      { title: "מחשב וירטואלי · Michael AI" },
      { name: "description", content: "צפייה חיה ושליטה בדפדפן הענן של הסוכנים, לצד צ'אט משימות ויומן פעולות." },
      { property: "og:title", content: "מחשב וירטואלי · Michael AI" },
      { property: "og:description", content: "צפייה חיה ושליטה בדפדפן הענן של הסוכנים." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ComputerPage,
});

// ---------- adapter: one interface, Live + Mock ----------
type Target = { id: string; name: string; kind: "vnc" | "team"; vncPath?: string };
type Status = "idle" | "work" | "done";
interface Adapter {
  mock: boolean;
  targets(): Promise<Target[]>;
  status(t: Target): Promise<{ busy: boolean; url: string }>;
  input(t: Target, p: TLiveInput): Promise<void>;
  close(t: Target): Promise<void>;
  task(t: Target, text: string): Promise<string | null>;
}
/** Agents' own cloud browsers (noVNC behind Caddy, same origin) — as in AppSidebar. */
const VNC: Target[] = [
  { id: "hermes", name: "Hermes", kind: "vnc", vncPath: "live-browser" },
  { id: "openclaw", name: "OpenClaw", kind: "vnc", vncPath: "live-browser-openclaw" },
];
const vncUrl = (p: string) => `/${p}/vnc.html?autoconnect=1&resize=scale&path=${p}/websockify`;

const liveAdapter: Adapter = {
  mock: false,
  async targets() {
    const team = await getTeam().catch(() => ({ bots: [] as { id: string; name: string; web: boolean }[] }));
    return [...VNC, ...team.bots.filter((b) => b.web).map((b): Target => ({ id: b.id, name: b.name, kind: "team" }))];
  },
  async status(t) { const r = await getLiveInfo(t.id); return { busy: r.busy, url: r.url }; },
  input: (t, p) => liveInput(t.id, p),
  close: (t) => liveClose(t.id),
  async task(t, text) { await chatTeamBot(t.id, text); return null; },
};
let mockStep = 0;
const mockAdapter: Adapter = {
  mock: true,
  async targets() { return [...VNC, ...mockComputerBots.map((b): Target => ({ ...b, kind: "team" }))]; },
  async status() { return { busy: false, url: "https://example.com/" }; },
  async input() { await new Promise((r) => setTimeout(r, 150)); },
  async close() {},
  async task() { await new Promise((r) => setTimeout(r, 600)); return mockComputerReplies[mockStep++ % mockComputerReplies.length] ?? ""; },
};

type LogItem = { at: number; t: string; ok: boolean };
type Msg = { w: "me" | "bot"; t: string };
const btn = "inline-flex min-h-11 items-center justify-center rounded-lg border border-border px-3 text-sm hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50";
const field = "min-h-11 w-full rounded-lg border border-input bg-background px-3 text-base outline-none focus:ring-2 focus:ring-ring";
const MISSING = "חסר בשרת";

function ComputerPage() {
  const [api, setApi] = useState<Adapter | null>(null);
  const [targets, setTargets] = useState<Target[]>([]);
  const [sel, setSel] = useState<string>("hermes");
  const [log, setLog] = useState<LogItem[]>([]);
  const [msgs, setMsgs] = useState<Record<string, Msg[]>>({});
  const [status, setStatus] = useState<Status>("idle");
  const [url, setUrl] = useState("");
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null);
  const [steps, setSteps] = useState<{ a: string; done: boolean }[]>([]);
  const stopRef = useRef(false);

  useEffect(() => {
    const a = isMockMode() ? mockAdapter : liveAdapter;
    setApi(a);
    a.targets().then(setTargets).catch(() => setTargets(VNC));
  }, []);
  const t = targets.find((x) => x.id === sel) ?? targets[0];
  const addLog = (s: string, ok = true) => setLog((l) => [{ at: Date.now(), t: s, ok }, ...l].slice(0, 200));

  // poll team bot status
  useEffect(() => {
    if (!api || !t || t.kind !== "team") return;
    let alive = true;
    const tick = () => api.status(t).then((r) => { if (alive) { setUrl(r.url); setStatus((s) => (r.busy ? "work" : s === "work" ? "done" : s)); } }).catch(() => {});
    tick();
    const iv = setInterval(tick, 4000);
    return () => { alive = false; clearInterval(iv); };
  }, [api, t?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const send = async (p: TLiveInput, label: string) => {
    if (!api || !t || t.kind !== "team") return;
    try { await api.input(t, p); addLog(label); } catch (e) { addLog(`${label} — ${e instanceof Error ? e.message : "נכשל"}`, false); }
  };

  return (
    <>
      <PageHeader title={<><Monitor className="size-5" /> מחשב וירטואלי {api?.mock && <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-xs font-medium text-amber-600 dark:text-amber-400">מצב Mock</span>}</>} />
      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
        <div className="mx-auto grid max-w-[1600px] gap-4 p-3 md:p-5 lg:grid-cols-[minmax(0,1fr)_380px]">
          <section className="min-w-0 space-y-3">
            <div className="flex flex-wrap gap-2">
              {targets.map((x) => (
                <button key={x.id} onClick={() => { setSel(x.id); setStatus("idle"); setUrl(""); }} className={cn(btn, t?.id === x.id && "bg-accent ring-1 ring-ring")}>{x.name}</button>
              ))}
            </div>
            {t && <div className="relative"><Screen key={t.id} t={t} mock={!!api?.mock} onClick={(x, y) => send({ type: "click", x, y }, `לחיצה (${Math.round(x * 100)}%, ${Math.round(y * 100)}%)`)} />
              {cursor && <MousePointer2 className="pointer-events-none absolute size-7 fill-primary text-primary drop-shadow transition-all duration-700" style={{ left: `${cursor.x * 100}%`, top: `${cursor.y * 100}%` }} />}</div>}
            {steps.length > 0 && (
              <div className="rounded-2xl border border-border bg-card p-3">
                <div className="mb-2 flex items-center gap-2"><Bot className="size-4" /><h2 className="flex-1 font-bold">טייס אוטומטי</h2>
                  {status === "work" && <button className={cn(btn, "text-destructive")} onClick={() => { stopRef.current = true; }}><Square className="ms-1 size-4" /> עצור</button>}</div>
                <ol className="space-y-1 text-sm">{steps.map((s, i) => <li key={i} className="flex items-center gap-2">{s.done ? <span className="text-success">✓</span> : <Loader2 className="size-4 animate-spin" />}<span>{i + 1}. {s.a}</span></li>)}</ol>
              </div>
            )}
            {url && <div className="truncate text-left text-xs text-muted-foreground" dir="ltr">{url}</div>}
            {t && <Controls t={t} send={send} onClose={async () => { if (api && t.kind === "team") { await api.close(t).catch(() => {}); addLog("סגירת דפדפן"); } }} />}
          </section>

          <aside className="min-w-0 space-y-4">
            {t && api && (
              <TaskPanel t={t} status={status} msgs={msgs[t.id] ?? []}
                onSend={async (text) => {
                  setMsgs((m) => ({ ...m, [t.id]: [...(m[t.id] ?? []), { w: "me", t: text }] }));
                  setStatus("work"); addLog(`משימה נשלחה: ${text.slice(0, 60)}`);
                  try {
                    if (api.mock && t.kind === "team") {
                      stopRef.current = false; setSteps([]);
                      for (const st of mockAutopilotSteps) {
                        if (stopRef.current) { addLog("הטייס נעצר ידנית", false); break; }
                        setCursor({ x: st.x, y: st.y });
                        setSteps((s) => [...s.map((x) => ({ ...x, done: true })), { a: st.a, done: false }]);
                        addLog(`טייס: ${st.a}`);
                        await new Promise((r) => setTimeout(r, 900));
                      }
                      setSteps((s) => s.map((x) => ({ ...x, done: true }))); setCursor(null);
                    }
                    const reply = await api.task(t, text);
                    if (reply) setMsgs((m) => ({ ...m, [t.id]: [...(m[t.id] ?? []), { w: "bot", t: reply }] }));
                    if (api.mock) setStatus("done");
                  } catch (e) { setStatus("idle"); addLog(`שליחת משימה נכשלה — ${e instanceof Error ? e.message : ""}`, false); }
                }} />
            )}
            <div className="rounded-2xl border border-border bg-card p-3">
              <h2 className="mb-2 font-bold">יומן פעולות</h2>
              {log.length === 0 ? <p className="py-4 text-center text-sm text-muted-foreground">עוד לא בוצעו פעולות</p> : (
                <ul className="max-h-72 space-y-1 overflow-y-auto text-sm">
                  {log.map((l, i) => (
                    <li key={i} className={cn("flex gap-2", !l.ok && "text-destructive")}>
                      <span className="shrink-0 tabular-nums text-muted-foreground">{new Date(l.at).toLocaleTimeString("he-IL")}</span>
                      <span className="min-w-0 break-words">{l.t}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </aside>
        </div>
      </div>
    </>
  );
}

function Screen({ t, mock, onClick }: { t: Target; mock: boolean; onClick: (x: number, y: number) => void }) {
  const box = "relative w-full overflow-hidden rounded-xl border border-border bg-muted aspect-[1366/900]";
  if (mock) {
    return (
      <div className={cn(box, "cursor-crosshair")} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); onClick((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height); }}>
        <div className="absolute inset-x-0 top-0 h-8 border-b border-border bg-card" />
        <div className="grid h-full place-items-center text-center text-sm text-muted-foreground">
          <div><Monitor className="mx-auto mb-2 size-10" />מסך מדומה של {t.name}<br />לחיצה כאן נרשמת ביומן</div>
        </div>
      </div>
    );
  }
  if (t.kind === "vnc" && t.vncPath) {
    return (
      <div className="space-y-1">
        <div className={box}><iframe src={vncUrl(t.vncPath)} title={`המחשב של ${t.name}`} className="absolute inset-0 size-full border-0" /></div>
        <a href={vncUrl(t.vncPath)} target="_blank" rel="noopener" className="inline-flex min-h-11 items-center gap-1 text-sm text-muted-foreground hover:underline"><ExternalLink className="size-4" /> פתח במסך מלא</a>
      </div>
    );
  }
  return <TeamFrame id={t.id} onClick={onClick} />;
}

function TeamFrame({ id, onClick }: { id: string; onClick: (x: number, y: number) => void }) {
  const [src, setSrc] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    let stop = false;
    const load = () => {
      const im = new Image();
      im.onload = () => { if (!stop) { setSrc(im.src); timer.current = setTimeout(load, 700); } };
      im.onerror = () => { if (!stop) timer.current = setTimeout(load, 2000); };
      im.src = `${liveFrameUrl(id)}?t=${Date.now()}`;
    };
    load();
    return () => { stop = true; if (timer.current) clearTimeout(timer.current); };
  }, [id]);
  const click = (e: RMouseEvent<HTMLImageElement>) => { const r = e.currentTarget.getBoundingClientRect(); onClick((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height); };
  return (
    <div className="relative w-full overflow-hidden rounded-xl border border-border bg-muted">
      {src ? <img src={src} alt="הדפדפן החי" onClick={click} draggable={false} className="block w-full cursor-crosshair select-none" />
        : <div className="grid aspect-[1366/900] place-items-center text-sm text-muted-foreground"><div className="text-center"><Loader2 className="mx-auto mb-2 size-5 animate-spin" />ממתין לדפדפן — הוא נפתח כשהבוט גולש</div></div>}
    </div>
  );
}

const KEYS = [["Enter", "Enter"], ["Tab", "Tab"], ["Escape", "Esc"], ["Backspace", "⌫"]] as const;

function Controls({ t, send, onClose }: { t: Target; send: (p: TLiveInput, label: string) => Promise<void>; onClose: () => void }) {
  const [addr, setAddr] = useState("");
  const [text, setText] = useState("");
  const off = t.kind === "vnc"; // noVNC agents: control directly inside the screen; no command API exists for them
  const tip = off ? `${MISSING}: אין פקודות API לדפדפן של ${t.name}. אפשר לשלוט ישירות במסך.` : undefined;
  const go = () => { if (addr.trim()) { void send({ type: "goto", url: addr.trim() }, `מעבר לכתובת ${addr.trim()}`); setAddr(""); } };
  const type = (submit: boolean) => { if (text) { void send({ type: "text", text, submit }, `הקלדה: ${text.slice(0, 40)}`); setText(""); } };
  return (
    <div className="space-y-2 rounded-2xl border border-border bg-card p-3" title={tip}>
      {off && <p className="text-xs text-muted-foreground">{tip}</p>}
      <div className="flex gap-2">
        <input dir="ltr" disabled={off} className={field} placeholder="https://…" value={addr} onChange={(e) => setAddr(e.target.value)} onKeyDown={(e) => e.key === "Enter" && go()} aria-label="כתובת" />
        <button disabled={off} className={btn} onClick={go}>עבור</button>
      </div>
      <div className="flex gap-2">
        <input disabled={off} className={field} placeholder="הקלד טקסט בשדה שנבחר" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) type(true); }} aria-label="טקסט להקלדה" />
        <button disabled={off} className={btn} onClick={() => type(false)}>הקלד</button>
      </div>
      <div className="flex flex-wrap gap-2">
        {KEYS.map(([k, l]) => <button key={k} disabled={off} className={btn} onClick={() => send({ type: "key", key: k }, `מקש ${l}`)}>{l}</button>)}
        <button disabled={off} className={btn} onClick={() => send({ type: "scroll", dy: -500 }, "גלילה למעלה")}>גלול למעלה</button>
        <button disabled={off} className={btn} onClick={() => send({ type: "scroll", dy: 500 }, "גלילה למטה")}>גלול למטה</button>
        <button disabled className={btn} title={`${MISSING}: אין פקודת חזרה אחורה`}>אחורה ({MISSING})</button>
        <button disabled className={btn} title={`${MISSING}: אין פקודת רענון`}>רענון ({MISSING})</button>
        <button disabled={off} className={cn(btn, "text-destructive")} onClick={onClose}>סגור דפדפן</button>
      </div>
    </div>
  );
}

function TaskPanel({ t, status, msgs, onSend }: { t: Target; status: Status; msgs: Msg[]; onSend: (text: string) => Promise<void> }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const label = { idle: "ממתין", work: "עובד על המסך", done: "סיים" }[status];
  const submit = async () => { const v = text.trim(); if (!v || busy) return; setBusy(true); setText(""); try { await onSend(v); } finally { setBusy(false); } };
  return (
    <div className="rounded-2xl border border-border bg-card p-3">
      <div className="mb-2 flex items-center gap-2">
        <h2 className="flex-1 font-bold">משימות ל{t.name}</h2>
        <span className={cn("rounded-full px-2 py-0.5 text-xs", status === "work" ? "bg-sky-500/15 text-sky-600 dark:text-sky-400" : status === "done" ? "bg-success/15 text-success" : "bg-muted text-muted-foreground")}>{label}</span>
      </div>
      {t.kind === "vnc" ? (
        <p className="text-sm text-muted-foreground">
          {MISSING}: אין נתיב שמחבר משימה לדפדפן הזה. אפשר לתת משימה ל{t.name} בעמוד הסוכן.{" "}
          <Link to="/agent/$agentId" params={{ agentId: t.id }} className="underline">לעמוד של {t.name}</Link>
        </p>
      ) : (
        <>
          <div className="mb-2 max-h-72 space-y-2 overflow-y-auto">
            {msgs.length === 0 && <p className="py-3 text-center text-sm text-muted-foreground">כתוב משימה, והבוט יבצע אותה בדפדפן</p>}
            {msgs.map((m, i) => <div key={i} className={cn("whitespace-pre-wrap rounded-xl px-3 py-2 text-sm", m.w === "me" ? "bg-user-bubble text-user-bubble-foreground" : "bg-muted")}>{m.t}</div>)}
            {msgs.length > 0 && msgs[msgs.length - 1]?.w === "me" && <p className="text-xs text-muted-foreground">התשובה תופיע בצ'אט של הבוט בעמוד "הצוות שלי".</p>}
          </div>
          <div className="flex gap-2">
            <input className={field} value={text} disabled={busy} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) void submit(); }} placeholder="לדוגמה: פתח את האתר ובדוק את טופס ההרשמה" aria-label="משימה" />
            <button className={btn} onClick={() => void submit()} disabled={busy || !text.trim()} aria-label="שלח משימה">{busy ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}</button>
          </div>
        </>
      )}
    </div>
  );
}
