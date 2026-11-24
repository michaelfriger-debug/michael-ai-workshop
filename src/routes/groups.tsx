import { CopyButton } from "@/components/app/ChatView";
import { AttachButton, FileChips, ImageChips, useTextFiles, withFiles } from "@/components/app/FileAttach";
import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as RMouseEvent } from "react";
import { toast } from "sonner";
import { Activity, ArrowRight, ChevronDown, Crown, FlaskConical, Globe, Loader2, MessagesSquare, Plus, Send, Settings, ShieldAlert, Trash2, UsersRound, Wallet, X } from "lucide-react";
import {
  getTeamRuns, resumeTeamRun, discardTeamRun, chatTeamBot, chatTeamGroup, getActivity, getLiveInfo, liveClose, liveFrameUrl, liveInput, teamShotUrl, clearTeamBot, createTeamBot, createTeamGroup, deleteTeamBot, deleteTeamGroup, getTeam, getTeamBot, getTeamGroup, patchTeamBot, patchTeamGroup, runTeamGroup, getIssues, setIssueStatus, deleteIssue, startUserTest, createTeamProject, stopTeamGroup, stopTeamBot, getTeamUsage, setTeamBudget, getTeamApprovals, decideTeamApproval, setTeamPerm,
  type TRunPause, type TUsage, type TApproval, type TPerm, type TActBot, type TActEntry, type TIssue, type TBot, type TBotFull, type TGroup, type TGroupFull, type TeamStatus,
} from "@/lib/api";
import { cn } from "@/lib/utils";
import { SupervisionSheet } from "@/components/team/TeamSupervision";
import { createChatSync } from "@/lib/chatSyncController";

export const Route = createFileRoute("/groups")({
  head: () => ({ meta: [{ title: "הצוות שלי · Michael AI" }, { name: "description", content: "בוטים וקבוצות עם זיכרון קבוע" }, { property: "og:title", content: "הצוות שלי · Michael AI" }, { property: "og:description", content: "בוטים וקבוצות עם זיכרון קבוע" }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: TeamPage,
});

// ---------- characters (original flat-shaded busts) ----------
const LOOKS = [
  { c: "#6d5efc", head: 0, eyes: 0, acc: 0 },
  { c: "#14b8a6", head: 1, eyes: 1, acc: 1 },
  { c: "#f59e0b", head: 2, eyes: 2, acc: 2 },
  { c: "#ec4899", head: 0, eyes: 1, acc: 3 },
  { c: "#3b82f6", head: 1, eyes: 2, acc: 4 },
  { c: "#22c55e", head: 2, eyes: 0, acc: 0 },
];
const lookOf = (i: number) => LOOKS[((i % LOOKS.length) + LOOKS.length) % LOOKS.length];

function Art({ look }: { look: number }) {
  const L = LOOKS[((look % LOOKS.length) + LOOKS.length) % LOOKS.length]!;
  const skin = "#e9d8c4";
  const shade = "rgba(0,0,0,.18)";
  return (
    <svg viewBox="0 0 100 100" className="size-full" aria-hidden>
      <rect width="100" height="100" fill={L.c} opacity=".28" />
      <path d="M12 100c2-22 18-32 38-32s36 10 38 32z" fill={L.c} />
      <path d="M50 68v-8" stroke={shade} strokeWidth="10" />
      {L.acc === 4 && <line x1="50" y1="12" x2="50" y2="24" stroke={L.c} strokeWidth="3" />}
      {L.acc === 4 && <circle cx="50" cy="11" r="4" fill={L.c} />}
      {L.acc === 1 && (<><circle cx="27" cy="38" r="8" fill={L.c} /><circle cx="73" cy="38" r="8" fill={L.c} /></>)}
      {L.head === 0 && <ellipse cx="50" cy="42" rx="22" ry="25" fill={skin} />}
      {L.head === 1 && <rect x="28" y="18" width="44" height="50" rx="9" fill={skin} />}
      {L.head === 2 && <path d="M50 16l22 12v28L50 68 28 56V28z" fill={skin} />}
      <path d="M50 16c14 0 22 10 22 26h-6c0-10-6-16-16-16z" fill={shade} opacity=".5" />
      {L.acc === 2 && <ellipse cx="50" cy="20" rx="28" ry="6" fill="none" stroke="#fde68a" strokeWidth="3" />}
      {L.acc === 3 && (<><path d="M30 40a20 20 0 0 1 40 0" fill="none" stroke="#1f2937" strokeWidth="4" /><rect x="24" y="38" width="7" height="12" rx="3" fill="#1f2937" /><rect x="69" y="38" width="7" height="12" rx="3" fill="#1f2937" /></>)}
      {L.acc === 0 && <path d="M28 30c4-14 40-14 44 0l-4 2c-6-9-30-9-36 0z" fill="#374151" />}
      {L.eyes === 0 && <rect x="34" y="38" width="32" height="9" rx="4.5" fill="#111827" />}
      {L.eyes === 0 && <rect x="38" y="40" width="10" height="3" rx="1.5" fill="#67e8f9" />}
      {L.eyes === 1 && (<><circle cx="40" cy="42" r="7" fill="none" stroke="#111827" strokeWidth="2.5" /><circle cx="60" cy="42" r="7" fill="none" stroke="#111827" strokeWidth="2.5" /><line x1="47" y1="42" x2="53" y2="42" stroke="#111827" strokeWidth="2.5" /><circle cx="40" cy="42" r="2.2" fill="#111827" /><circle cx="60" cy="42" r="2.2" fill="#111827" /></>)}
      {L.eyes === 2 && (<><circle cx="41" cy="42" r="3.2" fill="#111827" /><circle cx="59" cy="42" r="3.2" fill="#111827" /></>)}
      <path d="M42 56q8 6 16 0" fill="none" stroke="#9a6b4f" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  );
}

const ST: Record<TeamStatus, { label: string; dot: string; chip: string }> = {
  idle: { label: "ממתין", dot: "bg-zinc-500", chip: "text-zinc-400" },
  work: { label: "עובד", dot: "bg-amber-400 animate-pulse", chip: "text-amber-400" },
  think: { label: "חושב", dot: "bg-violet-400 animate-pulse", chip: "text-violet-400" },
  done: { label: "סיים", dot: "bg-emerald-400", chip: "text-emerald-400" },
};

function Avatar({ look, status, size = 48 }: { look: number; status?: TeamStatus; size?: number }) {
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <div className="size-full overflow-hidden rounded-full border border-border bg-muted"><Art look={look} /></div>
      {status && <span className={cn("absolute bottom-0 end-0 size-3 rounded-full border-2 border-background", ST[status].dot)} />}
    </div>
  );
}

function fmt(at: number) {
  if (!at) return "";
  const d = new Date(at);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" });
  return d.toLocaleDateString("he-IL", { day: "numeric", month: "short" });
}
const busy = (s: TeamStatus) => s === "work" || s === "think";
const field = "min-h-11 w-full rounded-lg border border-border bg-background px-3 text-base outline-none focus:ring-1 focus:ring-ring";
const area = "w-full resize-y rounded-lg border border-border bg-background px-3 py-2 text-base outline-none focus:ring-1 focus:ring-ring";

type View = { k: "list" } | { k: "bot"; id: string; gid?: string } | { k: "group"; id: string } | { k: "gchat"; id: string } | { k: "activity" };

// ---------- page ----------
function TeamPage() {
  const [bots, setBots] = useState<TBot[]>([]);
  const [groups, setGroups] = useState<TGroup[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [view, setView] = useState<View>({ k: "list" });
  const [adding, setAdding] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const t = await getTeam();
      setBots(t.bots);
      setGroups(t.groups);
    } catch {
      /* keep the last known state */
    } finally {
      setLoaded(true);
    }
  }, []);

  const anyBusy = bots.some((b) => busy(b.status));
  useEffect(() => {
    void refresh();
    const id = setInterval(() => void refresh(), anyBusy ? 3000 : 15000);
    return () => clearInterval(id);
  }, [refresh, anyBusy]);

  const botById = (id: string) => bots.find((b) => b.id === id);
  const grouped = new Set(groups.flatMap((g) => g.members));
  const loose = bots.filter((b) => !grouped.has(b.id));

  if (view.k === "bot")
    return <ChatScreen id={view.id} gid={view.gid} onBack={() => { setView(view.gid ? { k: "group", id: view.gid } : { k: "list" }); void refresh(); }} onChanged={refresh} />;
  if (view.k === "group") {
    const g = groups.find((x) => x.id === view.id);
    if (!g) return <div className="p-6 text-sm text-muted-foreground">הקבוצה לא נמצאה. <button className="underline" onClick={() => setView({ k: "list" })}>חזרה</button></div>;
    return <GroupScreen g={g} bots={bots} onBack={() => setView({ k: "list" })} onOpen={(id) => setView({ k: "bot", id, gid: g.id })} onChat={() => setView({ k: "gchat", id: g.id })} onChanged={refresh} />;
  }
  if (view.k === "activity") return <ActivityScreen onBack={() => setView({ k: "list" })} onOpenBot={(id) => setView({ k: "bot", id })} />;
  if (view.k === "gchat") {
    const g = groups.find((x) => x.id === view.id);
    if (!g) return <div className="p-6 text-sm text-muted-foreground">הקבוצה לא נמצאה. <button className="underline" onClick={() => setView({ k: "list" })}>חזרה</button></div>;
    return <GroupChat g={g} bots={bots} onBack={() => { setView({ k: "group", id: g.id }); void refresh(); }} onOpen={(id) => setView({ k: "bot", id, gid: g.id })} onChanged={refresh} />;
  }

  return (
    <div className="mx-auto flex h-full min-h-0 w-full max-w-2xl flex-col">
      <div className="flex items-center justify-between px-4 py-3">
        <h1 className="text-lg font-semibold">הצוות שלי</h1>
        <div className="flex items-center gap-2">
          <button onClick={() => setView({ k: "activity" })} aria-label="פעילות" className="flex min-h-11 items-center gap-1.5 rounded-full border border-border px-3 text-sm">
            <Activity className="size-4" /> פעילות{anyBusy ? <span className="size-2 animate-pulse rounded-full bg-amber-400" /> : null}
          </button>
          <button onClick={() => setAdding(true)} aria-label="הוספה" className="grid size-11 place-items-center rounded-full bg-primary text-primary-foreground">
            <Plus className="size-5" />
          </button>
        </div>
      </div>
      <div className="min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain pb-24">
        {!loaded && <div className="flex justify-center p-8"><Loader2 className="size-5 animate-spin text-muted-foreground" /></div>}
        {loaded && bots.length === 0 && groups.length === 0 && (
          <p className="px-6 py-10 text-center text-sm text-muted-foreground">עוד אין בוטים. לחץ על + כדי להוסיף את הראשון.</p>
        )}
        {groups.length > 0 && <div className="px-4 pb-1 pt-2 text-xs font-medium text-muted-foreground">קבוצות</div>}
        {groups.map((g) => {
          const ms = g.members.map(botById).filter(Boolean) as TBot[];
          const mgr = ms[0];
          return (
            <button key={g.id} onClick={() => setView({ k: "group", id: g.id })} className="flex min-h-16 w-full items-center gap-3 border-b border-border/50 px-4 py-2.5 text-start">
              <div className="flex shrink-0 -space-x-3 space-x-reverse" style={{ width: 56 }}>
                {ms.slice(0, 3).map((m) => (<div key={m.id} className="size-8 overflow-hidden rounded-full border-2 border-background bg-muted"><Art look={m.look} /></div>))}
                {ms.length === 0 && <div className="grid size-10 place-items-center rounded-full bg-muted"><UsersRound className="size-5" /></div>}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2"><span className="truncate font-medium">{g.name}</span><span className="shrink-0 text-xs text-muted-foreground">{ms.length} בוטים{ms.some((m) => busy(m.status)) ? ` · ${ms.filter((m) => busy(m.status)).length} עובדים` : ""}</span></div>
                <div className="truncate text-xs text-muted-foreground">{mgr ? `מנהל: ${mgr.name}` : "אין חברים"}</div>
                <div className="truncate text-sm text-muted-foreground">{g.last ? `${g.last.who ? g.last.who + ": " : ""}${g.last.t}` : g.context || "אין הודעות עדיין"}</div>
              </div>
            </button>
          );
        })}
        {loose.length > 0 && <div className="px-4 pb-1 pt-4 text-xs font-medium text-muted-foreground">בוטים ללא קבוצה</div>}
        {loose.map((b) => (
          <button key={b.id} onClick={() => setView({ k: "bot", id: b.id })} className="flex min-h-16 w-full items-center gap-3 border-b border-border/50 px-4 py-2.5 text-start">
            <Avatar look={b.look} status={b.status} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-medium">{b.name}</span>
                <span className="shrink-0 text-xs text-muted-foreground">{fmt(b.lastAt)}</span>
              </div>
              <div className="flex items-center gap-2 text-xs"><span className={ST[b.status].chip}>{ST[b.status].label}</span><span className="truncate text-muted-foreground">{b.role}</span></div>
              <div className="truncate text-sm text-muted-foreground">{b.last ? (b.last.w === "me" ? "אני: " : b.last.w === "ev" ? "• " : "") + b.last.t : "אין הודעות עדיין"}</div>
            </div>
          </button>
        ))}
      </div>
      {adding && <AddSheet bots={bots} groups={groups} onClose={() => setAdding(false)} onDone={() => { setAdding(false); void refresh(); }} onProject={async (id) => { await refresh(); setAdding(false); setView({ k: "gchat", id }); }} />}
    </div>
  );
}

// ---------- add sheet ----------
function ProjectForm({ onCreated }: { onCreated: (id: string) => void | Promise<void> }) {
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [brief, setBrief] = useState("");
  const [busy1, setBusy1] = useState(false);
  const go = async () => {
    if (!name.trim() || !brief.trim()) { toast.error("חסר שם או תיאור משימה"); return; }
    setBusy1(true);
    try { const r = await createTeamProject({ name: name.trim(), url: url.trim() || undefined, brief: brief.trim() }); await onCreated(r.id); }
    catch (e) { toast.error(e instanceof Error ? e.message : "שגיאה"); setBusy1(false); }
  };
  return (
    <div className="flex flex-col gap-3">
      <input className={field} placeholder="שם הפרויקט" value={name} onChange={(e) => setName(e.target.value)} />
      <input dir="ltr" className={field} placeholder="כתובת אתר (אם יש)" value={url} onChange={(e) => setUrl(e.target.value)} />
      <textarea className={area} rows={5} placeholder="מה המשימה? תאר במילים שלך מה אתה רוצה שייבדק, ייחקר או ינותח" value={brief} onChange={(e) => setBrief(e.target.value)} />
      <p className="text-xs text-muted-foreground">נוצר מנהל אחד לפרויקט. הוא מנתח את המשימה, יוצר את העובדים שהוא צריך, מפעיל אותם ובודק את העבודה שלהם, ובסוף מגיש לך דוח. אתה מדבר רק איתו. עלות עד כ-$2 לריצה.</p>
      <button onClick={() => void go()} disabled={busy1} className="min-h-12 rounded-lg bg-primary font-medium text-primary-foreground disabled:opacity-60">{busy1 ? "יוצר…" : "צור פרויקט והתחל"}</button>
    </div>
  );
}

function AddSheet({ bots, groups, onClose, onDone, onProject }: { bots: TBot[]; groups: TGroup[]; onClose: () => void; onDone: () => void; onProject: (id: string) => void | Promise<void> }) {
  const [tab, setTab] = useState<"project" | "bot" | "group">("project");
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const [web, setWeb] = useState(false);
  const [look, setLook] = useState(0);
  const [context, setContext] = useState("");
  const [sel, setSel] = useState<string[]>([]);
  const [grp, setGrp] = useState(groups[0]?.id ?? "__new");
  const [newGrp, setNewGrp] = useState("");
  const [saving, setSaving] = useState(false);

  const toggle = (id: string) => setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  const save = async () => {
    if (!name.trim()) { toast.error("חסר שם"); return; }
    if (tab === "group" && sel.length === 0) { toast.error("בחר לפחות בוט אחד"); return; }
    if (tab === "bot" && grp === "__new" && !newGrp.trim()) { toast.error("בחר קבוצה או תן שם לקבוצה חדשה"); return; }
    setSaving(true);
    try {
      if (tab === "bot") await createTeamBot({ name: name.trim(), role: role.trim(), web, look, ...(grp === "__new" ? { groupName: newGrp.trim() } : { groupId: grp }) });
      else await createTeamGroup({ name: name.trim(), context: context.trim(), members: sel });
      onDone();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "שגיאה בשמירה");
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end bg-black/60" onClick={onClose}>
      <div className="mx-auto max-h-[90dvh] w-full max-w-2xl overflow-y-auto rounded-t-2xl border border-border bg-card p-4 pb-8" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-center justify-between">
          <div className="flex gap-1 rounded-lg bg-muted p-1">
            {(["project", "bot", "group"] as const).map((t) => (
              <button key={t} onClick={() => setTab(t)} className={cn("min-h-9 rounded-md px-4 text-sm", tab === t ? "bg-background font-medium" : "text-muted-foreground")}>{t === "project" ? "פרויקט" : t === "bot" ? "בוט" : "קבוצה"}</button>
            ))}
          </div>
          <button onClick={onClose} aria-label="סגירה" className="grid size-10 place-items-center rounded-full"><X className="size-5" /></button>
        </div>
        {tab === "project" && <ProjectForm onCreated={onProject} />}
        <div className={cn("flex flex-col gap-3", tab === "project" && "hidden")}>
          <input className={field} placeholder={tab === "bot" ? "שם הבוט" : "שם הקבוצה"} value={name} onChange={(e) => setName(e.target.value)} />
          {tab === "bot" ? (
            <>
              <textarea className={area} rows={3} placeholder="תפקיד: מה הבוט עושה" value={role} onChange={(e) => setRole(e.target.value)} />
              <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-5" checked={web} onChange={(e) => setWeb(e.target.checked)} /><Globe className="size-4" /> גלישה באינטרנט</label>
              <div className="grid grid-cols-6 gap-2">
                {LOOKS.map((_, i) => (
                  <button key={i} onClick={() => setLook(i)} className={cn("rounded-full p-0.5", look === i ? "ring-2 ring-primary" : "opacity-70")}><Avatar look={i} size={44} /></button>
                ))}
              </div>
              <div className="text-xs text-muted-foreground">כל בוט חייב להיות בקבוצה</div>
              <select className={field} value={grp} onChange={(e) => setGrp(e.target.value)}>
                {groups.map((g) => (<option key={g.id} value={g.id}>{g.name}</option>))}
                <option value="__new">קבוצה חדשה…</option>
              </select>
              {grp === "__new" && <input className={field} placeholder="שם הקבוצה החדשה" value={newGrp} onChange={(e) => setNewGrp(e.target.value)} />}
            </>
          ) : (
            <>
              <textarea className={area} rows={2} placeholder="הקשר: על מה הקבוצה עובדת" value={context} onChange={(e) => setContext(e.target.value)} />
              <div className="text-xs text-muted-foreground">בחר בוטים. הראשון שנבחר הוא המנהל.</div>
              {bots.length === 0 && <p className="text-sm text-muted-foreground">אין עדיין בוטים. הוסף בוט קודם.</p>}
              <div className="flex flex-col gap-1">
                {bots.map((b) => {
                  const i = sel.indexOf(b.id);
                  return (
                    <button key={b.id} onClick={() => toggle(b.id)} className={cn("flex min-h-12 items-center gap-3 rounded-lg border px-3 text-start", i >= 0 ? "border-primary bg-primary/10" : "border-border")}>
                      <Avatar look={b.look} size={36} />
                      <span className="flex-1 truncate">{b.name}</span>
                      {i === 0 && <span className="flex items-center gap-1 text-xs text-amber-400"><Crown className="size-3.5" /> מנהל</span>}
                      {i > 0 && <span className="text-xs text-muted-foreground">{i + 1}</span>}
                    </button>
                  );
                })}
              </div>
            </>
          )}
          <button onClick={save} disabled={saving} className="mt-1 flex min-h-12 items-center justify-center gap-2 rounded-lg bg-primary font-medium text-primary-foreground disabled:opacity-60">
            {saving && <Loader2 className="size-4 animate-spin" />} {tab === "bot" ? "הוסף בוט" : "צור קבוצה"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------- chat ----------
function ChatScreen({ id, gid, onBack, onChanged }: { id: string; gid?: string | undefined; onBack: () => void; onChanged: () => void }) {
  const [bot, setBot] = useState<TBotFull | null>(null);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [edit, setEdit] = useState(false);
  const att = useTextFiles({ images: true });
  const endRef = useRef<HTMLDivElement>(null);
  const lastLen = useRef(0);
  const [pending, setPending] = useState<string | null>(null);
  const sync = useMemo(() => createChatSync<TBotFull>({ fetch: () => getTeamBot(id), onData: setBot, onPending: setPending }), [id]);

  const load = useCallback(async () => { await sync.refresh(); }, [sync]);

  const isBusy = bot ? busy(bot.status) : false;
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), isBusy ? 2500 : 10000);
    return () => clearInterval(t);
  }, [load, isBusy]);

  useEffect(() => {
    const n = (bot?.chat.length ?? 0) + (pending ? 1 : 0);
    if (n !== lastLen.current) { lastLen.current = n; endRef.current?.scrollIntoView({ block: "end" }); }
  }, [bot, pending]);

  const send = async () => {
    const t = withFiles(text.trim(), att.files);
    if ((!t && !att.images.length) || sending) return;
    const msg = t || "ראה את התמונה המצורפת";
    const prev = text;
    setSending(true);
    setText("");
    try {
      await sync.send(msg, () => chatTeamBot(id, msg, gid, att.images));
      att.clear();
      onChanged();
    } catch (e) {
      setText(prev);
      toast.error(e instanceof Error ? e.message : "השליחה נכשלה");
    } finally {
      setSending(false);
    }
  };

  if (!bot) return <div className="grid h-full place-items-center"><Loader2 className="size-5 animate-spin text-muted-foreground" /></div>;

  return (
    <div className="mx-auto flex h-full min-h-0 w-full max-w-5xl flex-col">
      <div className="flex items-center gap-3 border-b border-border px-3 py-2">
        <button onClick={onBack} aria-label="חזרה" className="grid size-10 place-items-center rounded-full"><ArrowRight className="size-5" /></button>
        <Avatar look={bot.look} status={bot.status} size={40} />
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium">{bot.name}</div>
          <div className={cn("text-xs", ST[bot.status].chip)}>{ST[bot.status].label}{bot.web ? " · גלישה פעילה" : ""}</div>
        </div>
        <button onClick={() => setEdit((v) => !v)} aria-label="הגדרות" className="grid size-10 place-items-center rounded-full"><Settings className="size-5" /></button>
      </div>
      <RunCards gids={[...(gid ? [gid] : []), `bot:${bot.id}`]} botId={bot.id} anyBusy={isBusy} />
      <ApprovalCards gids={[...(gid ? [gid] : []), `bot:${bot.id}`]} botId={bot.id} anyBusy={isBusy} />
      {edit && <EditPanel bot={bot} onSaved={() => { void load(); onChanged(); }} onDeleted={() => { onChanged(); onBack(); }} />}
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <BrowserPanel items={bot.chat.map((m) => ({ who: bot.name, t: m.t, img: m.img, at: m.at }))} candidates={[{ id: bot.id, name: bot.name }]} />
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain px-3 py-3">
        {bot.chat.length === 0 && !pending && <p className="py-10 text-center text-sm text-muted-foreground">אין הודעות עדיין. כתוב משימה ראשונה.</p>}
        <div className="flex flex-col gap-2">
          {bot.chat.map((m, i) =>
            m.w === "ev" && m.img && isChartMsg(m.t) ? (
              <ChartCard key={i} t={m.t} img={m.img} at={m.at} />
            ) : m.w === "ev" ? (
              <div key={i} className="flex flex-col items-center gap-1 self-center">
                <div className="rounded-full bg-muted px-3 py-1 text-xs text-muted-foreground">{m.t} · {fmt(m.at)}</div>
              </div>
            ) : (
              <div key={i} className={cn("max-w-[88%] break-words rounded-2xl px-3 py-2 text-sm leading-relaxed", m.w === "me" ? "self-start bg-primary text-primary-foreground" : "self-end bg-muted")}>
                {m.w === "me" ? <span className="whitespace-pre-wrap">{m.t}</span> : <Rich t={m.t} />}
                <div className="mt-1 flex items-center gap-1 text-[10px]"><span className="opacity-60">{fmt(m.at)}</span>{m.w !== "me" && <CopyButton text={m.t} className="opacity-60 hover:opacity-100" />}</div>
              </div>
            ),
          )}
          {pending && <div className="max-w-[88%] self-start whitespace-pre-wrap break-words rounded-2xl bg-primary px-3 py-2 text-sm leading-relaxed text-primary-foreground opacity-60">{pending}</div>}
          {isBusy && <div className="flex items-center gap-2 self-end text-xs text-muted-foreground"><Loader2 className="size-3.5 animate-spin" /> {bot.name} {ST[bot.status].label}…</div>}
          {isBusy && <button onClick={async () => { try { await stopTeamBot(bot.id); toast.success("עוצר…"); } catch (e) { toast.error(e instanceof Error ? e.message : "שגיאה"); } }} className="min-h-11 self-end rounded-lg border border-destructive/60 px-4 text-sm font-medium text-destructive">עצור</button>}
        </div>
        <div ref={endRef} />
      </div>
      <div className="border-t border-border p-3" style={{ paddingBottom: "max(12px, env(safe-area-inset-bottom, 0px))" }}>
      <FileChips files={att.files} onRemove={att.remove} />
      <ImageChips images={att.images} onRemove={att.removeImage} />
      <div className="flex items-end gap-2">
        <AttachButton images onFiles={(l) => void att.add(l)} disabled={sending || isBusy} />
        <textarea className={cn(area, "max-h-32 min-h-11 resize-none")} rows={1} placeholder={isBusy ? "הבוט עובד…" : "כתוב הודעה"} value={text} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }} />
        <button onClick={send} disabled={sending || (!text.trim() && !att.files.length && !att.images.length) || isBusy} aria-label="שליחה" className="grid size-11 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground disabled:opacity-50">
          {sending ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4 -scale-x-100" />}
        </button>
      </div>
      </div>
        </div>
      </div>
    </div>
  );
}

function EditPanel({ bot, onSaved, onDeleted }: { bot: TBotFull; onSaved: () => void; onDeleted: () => void }) {
  const [name, setName] = useState(bot.name);
  const [role, setRole] = useState(bot.role);
  const [web, setWeb] = useState(bot.web);
  const [look, setLook] = useState(bot.look);
  const [memory, setMemory] = useState(bot.memory);
  const [confirmDel, setConfirmDel] = useState(false);

  const save = async () => {
    try { await patchTeamBot(bot.id, { name: name.trim(), role: role.trim(), web, look, memory }); toast.success("נשמר"); onSaved(); }
    catch (e) { toast.error(e instanceof Error ? e.message : "שגיאה בשמירה"); }
  };
  const clear = async () => {
    try { await clearTeamBot(bot.id); toast.success("הצ׳אט נוקה"); onSaved(); } catch (e) { toast.error(e instanceof Error ? e.message : "שגיאה"); }
  };
  const del = async () => {
    try { await deleteTeamBot(bot.id); onDeleted(); } catch (e) { toast.error(e instanceof Error ? e.message : "שגיאה"); }
  };

  return (
    <div className="max-h-[55dvh] touch-pan-y overflow-y-auto overscroll-contain border-b border-border bg-card p-3">
      <div className="flex flex-col gap-3">
        <input className={field} value={name} onChange={(e) => setName(e.target.value)} placeholder="שם" />
        <textarea className={area} rows={3} value={role} onChange={(e) => setRole(e.target.value)} placeholder="תפקיד" />
        <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-5" checked={web} onChange={(e) => setWeb(e.target.checked)} /><Globe className="size-4" /> גלישה באינטרנט</label>
        <div className="grid grid-cols-6 gap-2">
          {LOOKS.map((_, i) => (<button key={i} onClick={() => setLook(i)} className={cn("rounded-full p-0.5", look === i ? "ring-2 ring-primary" : "opacity-70")}><Avatar look={i} size={40} /></button>))}
        </div>
        <div className="text-xs text-muted-foreground">זיכרון קבוע (מתעדכן אוטומטית אחרי כל שיחה)</div>
        <textarea className={area} rows={5} value={memory} onChange={(e) => setMemory(e.target.value)} />
        <div className="text-xs text-muted-foreground">עלות מצטברת: ${bot.cost.toFixed(3)}</div>
        <div className="flex flex-wrap gap-2">
          <button onClick={save} className="min-h-11 flex-1 rounded-lg bg-primary px-4 font-medium text-primary-foreground">שמור</button>
          <button onClick={clear} className="min-h-11 rounded-lg border border-border px-4 text-sm">נקה צ׳אט</button>
          {!confirmDel ? (
            <button onClick={() => setConfirmDel(true)} className="grid min-h-11 place-items-center rounded-lg border border-destructive/50 px-4 text-destructive" aria-label="מחיקה"><Trash2 className="size-4" /></button>
          ) : (
            <button onClick={del} className="min-h-11 rounded-lg bg-destructive px-4 text-sm font-medium text-destructive-foreground">בטוח? מחק בוט</button>
          )}
        </div>
      </div>
    </div>
  );
}

// ---------- group ----------
function GroupScreen({ g, bots, onBack, onOpen, onChat, onChanged }: { g: TGroup; bots: TBot[]; onBack: () => void; onOpen: (id: string) => void; onChat: () => void; onChanged: () => void }) {
  const [name, setName] = useState(g.name);
  const [context, setContext] = useState(g.context);
  const [confirmDel, setConfirmDel] = useState(false);
  const [edit, setEdit] = useState(false);
  const [sOn, setSOn] = useState(!!g.sched?.on);
  const [sTime, setSTime] = useState(g.sched?.time || "09:00");
  const [sText, setSText] = useState("");
  const [running, setRunning] = useState(false);
  useEffect(() => {
    if (!edit) return;
    let alive = true;
    getTeamGroup(g.id).then((f) => { if (!alive) return; setSOn(!!f.sched?.on); setSTime(f.sched?.time || "09:00"); setSText(f.sched?.text || ""); }).catch(() => {});
    return () => { alive = false; };
  }, [edit, g.id]);
  const { u: usage } = useUsage(g.id, false);
  const uline = (id: string) => { const x = usage?.byBot.find((b) => b.id === id); return x ? <div className="truncate text-xs text-muted-foreground"><M n={x.cost} /> · {tok(x.tin + x.tout)} טוקנים · {x.calls} קריאות</div> : null; };
  const members = g.members.map((id) => bots.find((b) => b.id === id)).filter(Boolean) as TBot[];
  const others = bots.filter((b) => !g.members.includes(b.id));

  const patch = async (p: Partial<{ name: string; context: string; members: string[]; sched: { on: boolean; time: string; text: string } }>, ok?: string) => {
    try { await patchTeamGroup(g.id, p); if (ok) toast.success(ok); onChanged(); }
    catch (e) { toast.error(e instanceof Error ? e.message : "שגיאה בשמירה"); }
  };
  const makeManager = (id: string) => patch({ members: [id, ...g.members.filter((x) => x !== id)] }, "המנהל עודכן");
  const remove = (id: string) => patch({ members: g.members.filter((x) => x !== id) });
  const add = (id: string) => patch({ members: [...g.members, id] });
  const del = async () => {
    try { await deleteTeamGroup(g.id); onChanged(); onBack(); } catch (e) { toast.error(e instanceof Error ? e.message : "שגיאה"); }
  };

  return (
    <div className="mx-auto flex h-full min-h-0 w-full max-w-2xl flex-col">
      <div className="flex items-center gap-3 border-b border-border px-3 py-2">
        <button onClick={onBack} aria-label="חזרה" className="grid size-10 place-items-center rounded-full"><ArrowRight className="size-5" /></button>
        <div className="min-w-0 flex-1"><div className="truncate font-medium">{g.name}</div><div className="text-xs text-muted-foreground">{members.length} בוטים{g.sched?.on ? ` · מתוזמן ${g.sched.time}` : ""}</div></div>
        <button onClick={() => setEdit((v) => !v)} aria-label="הגדרות" className="grid size-10 place-items-center rounded-full"><Settings className="size-5" /></button>
      </div>
      {edit && (
        <div className="max-h-[60dvh] touch-pan-y overflow-y-auto overscroll-contain border-b border-border bg-card p-3">
        <div className="flex flex-col gap-3">
          <input className={field} value={name} onChange={(e) => setName(e.target.value)} placeholder="שם הקבוצה" />
          <textarea className={area} rows={3} value={context} onChange={(e) => setContext(e.target.value)} placeholder="הקשר: על מה הקבוצה עובדת" />
          <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
            <label className="flex min-h-10 items-center justify-between gap-3 text-sm font-medium">
              <span>הרצה יומית מתוזמנת</span>
              <input type="checkbox" className="size-5" checked={sOn} onChange={(e) => setSOn(e.target.checked)} />
            </label>
            <input type="time" className={field} value={sTime} onChange={(e) => setSTime(e.target.value)} />
            <textarea className={area} rows={2} value={sText} onChange={(e) => setSText(e.target.value)} placeholder="ההודעה למנהל, למשל: בדוק את האתר ותחזיר דוח" />
            <button
              disabled={running || !sText.trim()}
              onClick={async () => {
                setRunning(true);
                try { await patchTeamGroup(g.id, { sched: { on: sOn, time: sTime, text: sText.trim() } }); const r = await runTeamGroup(g.id); toast.success(`הורץ: ${r.to ?? "המנהל"} עובד על זה`); onChanged(); }
                catch (e) { toast.error(e instanceof Error ? e.message : "שגיאה"); }
                finally { setRunning(false); }
              }}
              className="min-h-11 rounded-lg border border-border text-sm disabled:opacity-50"
            >{running ? "מריץ…" : "הרץ עכשיו"}</button>
            <p className="text-xs text-muted-foreground">כל הרצה עולה כסף. ההתראות והתקרות מוגדרות בסעיף "תקציב והתראות" למטה. אל תשאיר מופעל בלי צורך. לחץ "שמור" כדי לשמור.</p>
          </div>
          <div className="rounded-lg border border-border p-3"><div className="mb-2 text-sm font-medium">תקציב והתראות</div><BudgetForm gid={g.id} /></div>
          <div className="rounded-lg border border-border p-3"><div className="mb-2 text-sm font-medium">הרשאות ואישורים</div><PermForm gid={g.id} /></div>
          <div className="flex gap-2">
            <button onClick={() => patch({ name: name.trim() || g.name, context: context.trim(), sched: { on: sOn, time: sTime, text: sText.trim() } }, "נשמר")} className="min-h-11 flex-1 rounded-lg bg-primary font-medium text-primary-foreground">שמור</button>
            {!confirmDel ? (
              <button onClick={() => setConfirmDel(true)} aria-label="מחיקת קבוצה" className="grid min-h-11 place-items-center rounded-lg border border-destructive/50 px-4 text-destructive"><Trash2 className="size-4" /></button>
            ) : (
              <button onClick={del} className="min-h-11 rounded-lg bg-destructive px-4 text-sm font-medium text-destructive-foreground">בטוח? מחק קבוצה</button>
            )}
          </div>
          <p className="text-xs text-muted-foreground">מחיקת קבוצה לא מוחקת את הבוטים שלה.</p>
        </div>
        </div>
      )}
      <div className="min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain p-4 pb-24">
        <button onClick={onChat} className="mb-2 flex min-h-12 w-full items-center justify-center gap-2 rounded-lg bg-primary font-medium text-primary-foreground">
          <MessagesSquare className="size-4" /> צ׳אט הקבוצה
        </button>
        {members[0] && (
          <button onClick={() => onOpen(members[0]!.id)} className="mb-4 flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border border-border text-sm">
            צ׳אט פרטי עם המנהל: {members[0]!.name}
          </button>
        )}
        <div className="mb-1 text-xs font-medium text-muted-foreground">חברי הקבוצה</div>
        <div className="flex flex-col">
          {members.map((m, i) => (
            <div key={m.id} className="flex min-h-16 items-center gap-3 border-b border-border/50 py-2">
              <button onClick={() => onOpen(m.id)} className="flex min-w-0 flex-1 items-center gap-3 text-start">
                <Avatar look={m.look} status={m.status} size={44} />
                <div className="min-w-0">
                  <div className="flex items-center gap-2"><span className="truncate font-medium">{m.name}</span>{i === 0 && <span className="flex items-center gap-1 text-xs text-amber-400"><Crown className="size-3.5" /> מנהל</span>}</div>
                  <div className="truncate text-xs text-muted-foreground">{ST[m.status].label} · {m.role}</div>
                  {uline(m.id)}
                </div>
              </button>
              {i > 0 && <button onClick={() => makeManager(m.id)} className="min-h-10 rounded-lg border border-border px-2 text-xs">הפוך למנהל</button>}
              <button onClick={() => remove(m.id)} aria-label="הסר" className="grid size-10 place-items-center rounded-full text-muted-foreground"><X className="size-4" /></button>
            </div>
          ))}
        </div>
        {others.length > 0 && (
          <>
            <div className="mb-1 mt-5 text-xs font-medium text-muted-foreground">הוסף לקבוצה</div>
            <div className="flex flex-wrap gap-2">
              {others.map((b) => (
                <button key={b.id} onClick={() => add(b.id)} className="flex min-h-11 items-center gap-2 rounded-full border border-border pe-3 ps-1"><Avatar look={b.look} size={32} /><span className="text-sm">{b.name}</span><Plus className="size-3.5" /></button>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ---------- group chat ----------
function GroupChat({ g, bots, onBack, onOpen, onChanged }: { g: TGroup; bots: TBot[]; onBack: () => void; onOpen: (id: string) => void; onChanged: () => void }) {
  const [data, setData] = useState<TGroupFull | null>(null);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [ut, setUt] = useState(false);
  const [bud, setBud] = useState(false);
  const [sup, setSup] = useState(false);
  const att = useTextFiles();
  const endRef = useRef<HTMLDivElement>(null);
  const lastLen = useRef(0);
  const [pending, setPending] = useState<string | null>(null);
  const sync = useMemo(() => createChatSync<TGroupFull>({ fetch: () => getTeamGroup(g.id), onData: setData, onPending: setPending }), [g.id]);
  const members = g.members.map((id) => bots.find((b) => b.id === id)).filter(Boolean) as TBot[];
  const anyBusy = members.some((m) => busy(m.status));

  const load = useCallback(async () => { await sync.refresh(); }, [sync]);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), anyBusy ? 2500 : 10000);
    return () => clearInterval(t);
  }, [load, anyBusy]);

  useEffect(() => {
    const n = (data?.chat.length ?? 0) + (pending ? 1 : 0);
    if (n !== lastLen.current) { lastLen.current = n; endRef.current?.scrollIntoView({ block: "end" }); }
  }, [data, pending]);

  const send = async () => {
    const t = withFiles(text.trim(), att.files);
    if (!t || sending) return;
    const prev = text;
    setSending(true);
    setText("");
    try {
      await sync.send(t, () => chatTeamGroup(g.id, t));
      att.clear();
      onChanged();
    } catch (e) {
      setText(prev);
      toast.error(e instanceof Error ? e.message : "השליחה נכשלה");
    } finally {
      setSending(false);
    }
  };

  const byName = (n?: string) => members.find((m) => m.name === n);
  const chat = data?.chat ?? [];

  return (
    <div className="mx-auto flex h-full min-h-0 w-full max-w-5xl flex-col">
      <div className="flex items-center gap-3 border-b border-border px-3 py-2">
        <button onClick={onBack} aria-label="חזרה" className="grid size-10 place-items-center rounded-full"><ArrowRight className="size-5" /></button>
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium">{g.name}</div>
          <div className="text-xs text-muted-foreground">{members.length} בוטים{anyBusy ? " · עובדים עכשיו" : ""}</div>
        </div>
        <button onClick={() => setSup(true)} aria-label="פיקוח וניהול" className="grid size-10 shrink-0 place-items-center rounded-full border border-border"><ShieldAlert className="size-5" /></button>
        <button onClick={() => setUt(true)} aria-label="בדיקת משתמשים" className="grid size-10 shrink-0 place-items-center rounded-full border border-border"><FlaskConical className="size-5" /></button>
        <div className="flex -space-x-2 space-x-reverse">
          {members.slice(0, 4).map((m) => (<button key={m.id} onClick={() => onOpen(m.id)} aria-label={m.name} className="size-8 overflow-hidden rounded-full border-2 border-background bg-muted"><Art look={m.look} /></button>))}
        </div>
      </div>
      <UsageBar gid={g.id} anyBusy={anyBusy} managerId={members[0]?.id} onBudget={() => setBud(true)} />
      <RunCards gids={[g.id]} anyBusy={anyBusy} />
      <ApprovalCards gids={[g.id]} anyBusy={anyBusy} />
      {bud && <BudgetSheet gid={g.id} onClose={() => setBud(false)} />}
      {sup && <SupervisionSheet gid={g.id} bots={members} onClose={() => setSup(false)} onChanged={() => { void load(); onChanged(); }} />}
      {ut && <UserTestSheet gid={g.id} onClose={() => setUt(false)} onStarted={() => { void load(); onChanged(); }} />}
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <BrowserPanel items={chat.map((m) => ({ who: m.who, t: m.t, img: m.img, at: m.at }))} candidates={members.map((m) => ({ id: m.id, name: m.name }))} />
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain px-3 py-3">
        {!data && <div className="flex justify-center p-8"><Loader2 className="size-5 animate-spin text-muted-foreground" /></div>}
        {data && chat.length === 0 && !pending && <p className="py-10 text-center text-sm text-muted-foreground">אין הודעות עדיין. כתוב משימה: המנהל יענה ויעביר לצוות. אפשר לפנות לבוט מסוים עם @שם.</p>}
        <div className="flex flex-col gap-2">
          {chat.map((m, i) => {
            const who = byName(m.who);
            if (m.w === "ev" && m.img && isChartMsg(m.t)) return <ChartCard key={i} t={m.t} img={m.img} at={m.at} who={m.who} />;
            if (m.w === "ev") return (
              <div key={i} className="flex flex-col items-center gap-1 self-center">
                <div className="rounded-full bg-muted px-3 py-1 text-xs text-muted-foreground">{m.who ? `${m.who}: ` : ""}{m.t} · {fmt(m.at)}</div>
              </div>
            );
            if (m.w === "me") return (
              <div key={i} className="max-w-[88%] self-start whitespace-pre-wrap break-words rounded-2xl bg-primary px-3 py-2 text-sm leading-relaxed text-primary-foreground">
                {m.t}<div className="mt-1 text-[10px] opacity-60">{fmt(m.at)}</div>
              </div>
            );
            return (
              <div key={i} className="flex max-w-[96%] items-end gap-2 self-end">
                <div className="min-w-0 break-words rounded-2xl bg-muted px-3 py-2 text-sm leading-relaxed">
                  <div className="mb-0.5 text-xs font-medium text-muted-foreground">{m.who}</div>
                  <Rich t={m.t} /><div className="mt-1 flex items-center gap-1 text-[10px]"><span className="opacity-60">{fmt(m.at)}</span><CopyButton text={m.t} className="opacity-60 hover:opacity-100" /></div>
                </div>
                {who ? <button onClick={() => onOpen(who.id)} className="shrink-0" aria-label={who.name}><Avatar look={who.look} size={32} /></button> : null}
              </div>
            );
          })}
          {pending && <div className="max-w-[88%] self-start whitespace-pre-wrap break-words rounded-2xl bg-primary px-3 py-2 text-sm leading-relaxed text-primary-foreground opacity-60">{pending}</div>}
          {anyBusy && <div className="flex items-center gap-2 self-end text-xs text-muted-foreground"><Loader2 className="size-3.5 animate-spin" /> {members.filter((m) => busy(m.status)).map((m) => m.name).join(", ")} עובדים…</div>}
          {anyBusy && <button onClick={async () => { try { await stopTeamGroup(g.id); toast.success("עוצר את כולם…"); await load(); onChanged(); } catch (e) { toast.error(e instanceof Error ? e.message : "שגיאה"); } }} className="min-h-11 self-end rounded-lg border border-destructive/60 px-4 text-sm font-medium text-destructive">עצור הכל</button>}
        </div>
        <div ref={endRef} />
      </div>
      <div className="border-t border-border p-3" style={{ paddingBottom: "max(12px, env(safe-area-inset-bottom, 0px))" }}>
        <div className={cn("mb-2 flex gap-1.5 overflow-x-auto", g.project && "hidden")}>
          {members.map((m, i) => (<button key={m.id} onClick={() => setText((t) => `@${m.name} ${t}`)} className="flex min-h-8 shrink-0 items-center gap-1 rounded-full border border-border px-2 text-xs">{i === 0 && <Crown className="size-3 text-amber-400" />}@{m.name}</button>))}
        </div>
        <FileChips files={att.files} onRemove={att.remove} />
        <div className="flex items-end gap-2">
          <AttachButton onFiles={(l) => void att.add(l)} disabled={sending} />
          <textarea className={cn(area, "max-h-32 min-h-11 resize-none")} rows={1} placeholder={g.project ? "כתוב למנהל הפרויקט" : "כתוב לקבוצה (המנהל יענה)"} value={text} onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }} />
          <button onClick={send} disabled={sending || (!text.trim() && !att.files.length)} aria-label="שליחה" className="grid size-11 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground disabled:opacity-50">
            {sending ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4 -scale-x-100" />}
          </button>
        </div>
      </div>
        </div>
      </div>
    </div>
  );
}

const money = (n: number) => `$${n < 1 ? n.toFixed(3) : n.toFixed(2)}`;
const tok = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(Math.round(n)));
const M = ({ n }: { n: number }) => <bdi>{money(n)}</bdi>;
const RUN_ST: Record<string, string> = { running: "רץ עכשיו", waiting_approval: "ממתין לאישור", done: "הסתיים", stopped: "נעצר", error: "שגיאה", queued: "בתור" };

/** Live cost/token numbers straight from the server ledger. */
function useUsage(gid: string, fast: boolean) {
  const [u, setU] = useState<TUsage | null>(null);
  const [err, setErr] = useState(false);
  const load = useCallback(async () => {
    try { setU(await getTeamUsage(gid)); setErr(false); } catch { setErr(true); }
  }, [gid]);
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), fast ? 2500 : 12000);
    return () => clearInterval(t);
  }, [load, fast]);
  return { u, err, reload: load };
}

function UsageBar({ gid, anyBusy, managerId, onBudget }: { gid: string; anyBusy: boolean; managerId?: string | undefined; onBudget: () => void }) {
  const { u, err } = useUsage(gid, anyBusy);
  const [open, setOpen] = useState(false);
  const cur = u?.runs.find((r) => r.status === "running");
  const last = u?.runs[0];
  const pb = u?.budgets.project;
  const spent = u?.project.cost ?? 0;
  const pct = pb && pb.hard && pb.cap ? Math.min(100, (spent / pb.cap) * 100) : null;
  return (
    <div className="border-b border-border bg-card/50">
      <button onClick={() => setOpen((v) => !v)} aria-expanded={open} className="flex min-h-11 w-full items-center gap-2 px-3 text-start text-xs">
        <Wallet className="size-4 shrink-0 text-muted-foreground" />
        {!u ? (
          <span className="flex-1 text-muted-foreground">{err ? "אין חיבור לנתוני העלות" : "טוען עלויות…"}</span>
        ) : !u.ok ? (
          <span className="flex-1 text-muted-foreground">מסד העלויות לא זמין</span>
        ) : (
          <span className="min-w-0 flex-1 truncate">
            <b><M n={spent} /></b> פרויקט <span className="text-muted-foreground">(מאז 02.11.2026)</span> · {tok(u.project.tin + u.project.tout)} טוקנים
            {cur ? <span className="text-amber-400"> · ריצה עכשיו <M n={cur.cost} /> · {tok(cur.tin + cur.tout)}</span> : last ? <span className="text-muted-foreground"> · ריצה אחרונה <M n={last.cost} /></span> : null}
          </span>
        )}
        <ChevronDown className={cn("size-4 shrink-0 transition-transform", open && "rotate-180")} />
      </button>
      {pct !== null && <div className="h-1 bg-muted"><div className={cn("h-full", pct > 90 ? "bg-destructive" : "bg-primary")} style={{ width: `${pct}%` }} /></div>}
      {open && u && u.ok && pb && (
        <div className="flex flex-col gap-3 px-3 pb-3 text-xs">
          <div className="text-muted-foreground">
            התראה בפרויקט ב-<M n={pb.warn} /> · {pb.cap != null ? (pb.hard ? <>תקרה קשיחה <M n={pb.cap} /></> : <>יעד <M n={pb.cap} /> (התראה בלבד)</>) : "ללא תקרה"} · עד {u.limits.calls} קריאות למודל בריצה
          </div>
          <div className="flex flex-col">
            {u.byBot.length === 0 && <div className="py-2 text-muted-foreground">עדיין לא נרשמה צריכה.</div>}
            {u.byBot.map((b) => (
              <div key={b.id} className="flex items-center justify-between gap-2 border-b border-border/50 py-1.5">
                <div className="min-w-0">
                  <div className="truncate font-medium">{b.name}{b.id === managerId ? " · מנהל" : ""}</div>
                  <div className="truncate text-muted-foreground">{b.role}</div>
                </div>
                <div className="shrink-0 text-end">
                  <div className="font-medium"><M n={b.cost} /></div>
                  <div className="text-muted-foreground">{tok(b.tin)} נכנסים · {tok(b.tout)} יוצאים · {b.calls} קריאות</div>
                </div>
              </div>
            ))}
          </div>
          {u.runs.length > 0 && (
            <div className="flex flex-col gap-1">
              <div className="font-medium text-muted-foreground">ריצות אחרונות</div>
              {u.runs.slice(0, 4).map((r) => (
                <div key={r.id} className="flex items-center justify-between gap-2">
                  <div className="min-w-0 truncate">{r.kind === "chat" ? "שיחה" : "משימה"} · {RUN_ST[r.status] ?? r.status} · {fmt(r.startedAt)}{r.goal ? ` · ${r.goal.slice(0, 30)}` : ""}</div>
                  <div className="shrink-0 text-muted-foreground"><M n={r.cost} /> · {tok(r.tin + r.tout)}</div>
                </div>
              ))}
            </div>
          )}
          <button onClick={onBudget} className="min-h-10 rounded-lg border border-border text-sm">הגדרות תקציב והתראות</button>
        </div>
      )}
    </div>
  );
}


// ---------- approvals (stage 1c) ----------
const APPR_ST: Record<string, string> = { pending: "ממתין", approved: "אושר", consumed: "אושר ובוצע", rejected: "נדחה", expired: "פג תוקף", cancelled: "בוטל", invalidated: "בוטל (העמוד השתנה)" };
const TOOL_HE: Record<string, string> = { browse: "פתיחת עמוד", click: "לחיצה", type: "הקלדה", http_check: "בדיקת HTTP", report_issue: "דיווח בעיה", create_bot: "יצירת בוט", ask_bot: "האצלה", ask_parallel: "האצלה מקבילית" };

/** Pending + recent approval requests for one or more scopes (a group id, or `bot:<id>` for a private chat). */
function useApprovals(gids: string[], fast: boolean) {
  const [items, setItems] = useState<TApproval[]>([]);
  const [perm, setPerm] = useState<TPerm | null>(null);
  const [ttl, setTtl] = useState(60);
  const key = gids.join("|");
  const load = useCallback(async () => {
    try {
      const rs = await Promise.all(key.split("|").filter(Boolean).map((g) => getTeamApprovals(g)));
      setItems(rs.flatMap((r) => r.items).sort((x, y) => (x.state === "pending" ? 0 : 1) - (y.state === "pending" ? 0 : 1) || (x.state === "pending" ? x.requestedAt - y.requestedAt : y.requestedAt - x.requestedAt)));
      if (rs[0]) { setPerm(rs[0].perm); setTtl(rs[0].ttlMin); }
    } catch { /* keep last */ }
  }, [key]);
  const hasPending = items.some((i) => i.state === "pending");
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), fast || hasPending ? 2500 : 15000);
    return () => clearInterval(t);
  }, [load, fast, hasPending]);
  return { items, perm, ttl, reload: load };
}

function ApprovalCard({ it, onDone }: { it: TApproval; onDone: () => void }) {
  const [busyD, setBusyD] = useState<"" | "approve" | "reject">("");
  const mins = Math.max(0, Math.round((it.expiresAt - Date.now()) / 60000));
  const decide = async (d: "approve" | "reject") => {
    if (busyD) return;
    setBusyD(d);
    try { await decideTeamApproval(it.id, d); toast.success(d === "approve" ? "אושר. הפעולה הזו בלבד תתבצע פעם אחת" : "נדחה. הפעולה לא תתבצע"); }
    catch (e) { toast.error(e instanceof Error ? e.message : "השמירה נכשלה"); }
    finally { setBusyD(""); onDone(); }
  };
  return (
    <div role="group" aria-label="בקשת אישור" className="rounded-xl border border-amber-500/50 bg-amber-500/10 p-3 text-sm">
      <div className="flex items-start gap-2">
        <ShieldAlert className="mt-0.5 size-5 shrink-0 text-amber-500" />
        <div className="min-w-0 flex-1">
          <div className="font-medium">{it.botName} מבקש אישור</div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-amber-600 dark:text-amber-400">{it.categoryHe}</span>
            <span>{TOOL_HE[it.tool] ?? it.tool}</span>
            <span>פג בעוד {mins} דק׳</span>
          </div>
        </div>
      </div>
      <p className="mt-2 break-words font-medium">{it.summary}</p>
      {it.target && <p dir="auto" className="mt-1 break-all text-xs text-muted-foreground">יעד: {it.target}</p>}
      {it.reasons.length > 0 && (
        <ul className="mt-2 list-disc ps-5 text-xs text-muted-foreground">{it.reasons.slice(0, 4).map((r, i) => <li key={i} className="break-words">{r}</li>)}</ul>
      )}
      {it.shot && <img src={teamShotUrl(it.shot)} alt="העמוד לפני הפעולה" loading="lazy" className="mt-2 max-h-40 w-auto max-w-full rounded-lg border border-border object-contain" />}
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button onClick={() => void decide("reject")} disabled={!!busyD} className="min-h-11 rounded-lg border border-border bg-background font-medium disabled:opacity-50">{busyD === "reject" ? "דוחה…" : "דחה"}</button>
        <button onClick={() => void decide("approve")} disabled={!!busyD} className="min-h-11 rounded-lg bg-primary font-medium text-primary-foreground disabled:opacity-50">{busyD === "approve" ? "מאשר…" : "אשר"}</button>
      </div>
      <p className="mt-2 text-[11px] text-muted-foreground">האישור חל רק על הפעולה הזו, פעם אחת. פעולה נוספת תבקש אישור חדש.</p>
    </div>
  );
}

// ---------- paused runs after a server restart (stage 1d) ----------
function RunCards({ gids, botId, anyBusy }: { gids: string[]; botId?: string; anyBusy: boolean }) {
  const [items, setItems] = useState<TRunPause[]>([]);
  const [busy, setBusy] = useState("");
  const key = gids.join("|");
  const load = useCallback(async () => {
    try {
      const rs = await Promise.all(key.split("|").filter(Boolean).map((g) => getTeamRuns(g)));
      setItems(rs.flatMap((r) => r.items).filter((x) => x.status === "paused"));
    } catch { /* keep last */ }
  }, [key]);
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), anyBusy ? 4000 : 15000);
    return () => clearInterval(t);
  }, [load, anyBusy]);
  const shown = items.filter((i) => !botId || i.botId === botId);
  if (!shown.length) return null;
  const act = async (it: TRunPause, kind: "resume" | "discard") => {
    if (busy) return;
    setBusy(it.id + kind);
    try {
      if (kind === "resume") { await resumeTeamRun(it.id); toast.success("הריצה ממשיכה. פעולה רגישה תבקש אישור חדש"); }
      else { await discardTeamRun(it.id); toast.success("הריצה בוטלה"); }
    } catch (e) { toast.error(e instanceof Error ? e.message : "הפעולה נכשלה"); }
    finally { setBusy(""); void load(); }
  };
  return (
    <div className="max-h-[50vh] overflow-y-auto border-b border-border bg-background px-3 py-2" aria-live="polite">
      <div className="flex flex-col gap-2">
        {shown.map((it) => (
          <div key={it.id} role="group" aria-label="ריצה מושהית" className="rounded-xl border border-sky-500/50 bg-sky-500/10 p-3 text-sm">
            <div className="flex items-start gap-2">
              <Activity className="mt-0.5 size-5 shrink-0 text-sky-500" />
              <div className="min-w-0 flex-1">
                <div className="font-medium">{it.botName}: הריצה מושהית</div>
                <p className="mt-0.5 break-words text-xs text-muted-foreground">{it.note || "השרת הופעל מחדש בזמן שהריצה חיכתה לאישור."}</p>
              </div>
            </div>
            {it.goal && <p dir="auto" className="mt-2 line-clamp-2 break-words text-xs text-muted-foreground">משימה: {it.goal}</p>}
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button onClick={() => void act(it, "discard")} disabled={!!busy} className="min-h-11 rounded-lg border border-border bg-background font-medium disabled:opacity-50">בטל ריצה</button>
              <button onClick={() => void act(it, "resume")} disabled={!!busy} className="min-h-11 rounded-lg bg-primary font-medium text-primary-foreground disabled:opacity-50">המשך ריצה</button>
            </div>
            <p className="mt-2 text-[11px] text-muted-foreground">הפעולה שחיכתה לאישור לא בוצעה. אם היא עדיין נחוצה, הסוכן יבקש אישור חדש.</p>
          </div>
        ))}
      </div>
    </div>
  );
}

function ApprovalCards({ gids, botId, anyBusy }: { gids: string[]; botId?: string; anyBusy: boolean }) {
  const { items, reload } = useApprovals(gids, anyBusy);
  const pending = items.filter((i) => i.state === "pending" && (!botId || i.botId === botId));
  if (!pending.length) return null;
  return (
    <div className="max-h-[60vh] overflow-y-auto border-b border-border bg-background px-3 py-2" aria-live="polite">
      <div className="flex flex-col gap-2">
        {pending.length > 1 && <div className="text-xs font-medium text-amber-600 dark:text-amber-400">{pending.length} בקשות ממתינות לאישור שלך</div>}
        {pending.map((it) => <ApprovalCard key={it.id} it={it} onDone={() => void reload()} />)}
      </div>
    </div>
  );
}

const PERM_TOOLS: [string, string][] = [["browse", "פתיחת אתרים"], ["click", "לחיצות"], ["type", "הקלדה בשדות"], ["http_check", "בדיקות HTTP"], ["report_issue", "דיווח על בעיות"], ["create_bot", "יצירת בוטים"]];

function PermForm({ gid }: { gid: string }) {
  const { items, perm, ttl, reload } = useApprovals([gid], false);
  const [saving, setSaving] = useState(false);
  const save = async (p: { mode?: "standard" | "strict"; tools?: Record<string, boolean> }) => {
    setSaving(true);
    try { await setTeamPerm(gid, p); await reload(); toast.success("ההרשאות נשמרו"); } catch (e) { toast.error(e instanceof Error ? e.message : "השמירה נכשלה"); } finally { setSaving(false); }
  };
  const hist = items.filter((i) => i.state !== "pending").slice(0, 8);
  if (!perm) return <p className="text-xs text-muted-foreground">טוען הרשאות…</p>;
  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-muted-foreground">מחיקה, פרסום, תשלום, שינוי הגדרות ושליחת טפסים תמיד מחכים לאישור שלך. אישור תקף עד {ttl} דקות ולפעולה אחת בלבד.</p>
      <label className="flex min-h-11 items-center justify-between gap-3 text-sm">
        <span className="min-w-0">מצב מחמיר: כל לחיצה והקלדה דורשות אישור<span className="block text-xs text-muted-foreground">מומלץ לאתרים שלא בדקת לפני כן</span></span>
        <input type="checkbox" className="size-5 shrink-0" checked={perm.mode === "strict"} disabled={saving} onChange={(e) => void save({ mode: e.target.checked ? "strict" : "standard" })} />
      </label>
      <div className="flex flex-col">
        <div className="mb-1 text-xs font-medium text-muted-foreground">כלים מותרים בפרויקט</div>
        {PERM_TOOLS.map(([k, label]) => (
          <label key={k} className="flex min-h-11 items-center justify-between gap-3 border-b border-border/50 text-sm last:border-0">
            <span>{label}</span>
            <input type="checkbox" className="size-5 shrink-0" checked={perm.tools[k] !== false} disabled={saving} onChange={(e) => void save({ tools: { [k]: e.target.checked } })} />
          </label>
        ))}
      </div>
      <div className="flex flex-col gap-1">
        <div className="text-xs font-medium text-muted-foreground">בקשות אחרונות</div>
        {hist.length === 0 && <div className="text-xs text-muted-foreground">עדיין לא היו בקשות אישור.</div>}
        {hist.map((h) => (
          <div key={h.id} className="rounded-lg border border-border/60 px-2 py-1.5 text-xs">
            <div className="flex items-center justify-between gap-2"><span className="font-medium">{APPR_ST[h.state] ?? h.state}</span><span className="text-muted-foreground">{fmt(h.requestedAt)}</span></div>
            <div className="break-words text-muted-foreground">{h.botName}: {h.summary}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function BudgetForm({ gid, onSaved }: { gid: string; onSaved?: () => void }) {
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [pWarn, setPWarn] = useState("");
  const [pCap, setPCap] = useState("");
  const [pHard, setPHard] = useState(false);
  const [rWarn, setRWarn] = useState("");
  const [rCap, setRCap] = useState("");
  const [rHard, setRHard] = useState(false);
  const [calls, setCalls] = useState(0);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let alive = true;
    getTeamUsage(gid).then((u) => {
      if (!alive) return;
      setPWarn(String(u.budgets.project.warn)); setPCap(u.budgets.project.cap == null ? "" : String(u.budgets.project.cap)); setPHard(!!u.budgets.project.hard);
      setRWarn(String(u.budgets.run.warn)); setRCap(u.budgets.run.cap == null ? "" : String(u.budgets.run.cap)); setRHard(!!u.budgets.run.hard);
      setCalls(u.limits.calls); setState("ready");
    }).catch(() => { if (alive) setState("failed"); });
    return () => { alive = false; };
  }, [gid]);
  const num = (v: string) => (v.trim() === "" ? null : Number(v.replace(",", ".")));
  const save = async () => {
    const [pw, pc, rw, rc] = [pWarn, pCap, rWarn, rCap].map(num) as [number | null, number | null, number | null, number | null];
    if ([pw, pc, rw, rc].some((x) => x !== null && (!Number.isFinite(x) || x < 0))) { toast.error("סכום לא תקין"); return; }
    if ((pHard && pc === null) || (rHard && rc === null)) { toast.error("תקרה קשיחה דורשת סכום"); return; }
    setSaving(true);
    try {
      await setTeamBudget(gid, { scope: "project", warn: pw, cap: pc, hard: pHard && pc !== null });
      await setTeamBudget(gid, { scope: "run", warn: rw, cap: rc, hard: rHard && rc !== null });
      toast.success("התקציב נשמר");
      onSaved?.();
    } catch (e) { toast.error(e instanceof Error ? e.message : "השמירה נכשלה"); }
    finally { setSaving(false); }
  };
  if (state === "loading") return <div className="flex justify-center p-4"><Loader2 className="size-5 animate-spin text-muted-foreground" /></div>;
  if (state === "failed") return <p className="p-2 text-sm text-muted-foreground">לא ניתן לטעון את הגדרות התקציב מהשרת.</p>;
  const box = (title: string, w: string, setW: (v: string) => void, c: string, setC: (v: string) => void, h: boolean, setH: (v: boolean) => void, defW: string) => (
    <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
      <div className="text-sm font-medium">{title}</div>
      <label className="flex flex-col gap-1 text-xs text-muted-foreground">התראה כשהעלות מגיעה ל- ($, 0 = בלי התראות)
        <input dir="ltr" type="number" inputMode="decimal" min="0" step="0.5" className={field} value={w} onChange={(e) => setW(e.target.value)} placeholder={`ברירת מחדל ${defW}`} />
      </label>
      <label className="flex flex-col gap-1 text-xs text-muted-foreground">תקרה ($, ריק = ללא תקרה)
        <input dir="ltr" type="number" inputMode="decimal" min="0" step="0.5" className={field} value={c} onChange={(e) => setC(e.target.value)} placeholder="ללא תקרה" />
      </label>
      <label className="flex min-h-10 items-center justify-between gap-3 text-sm">
        <span>לעצור אוטומטית בהגעה לתקרה</span>
        <input type="checkbox" className="size-5" checked={h} onChange={(e) => setH(e.target.checked)} />
      </label>
    </div>
  );
  return (
    <div className="flex flex-col gap-3">
      {box("הפרויקט כולו (מצטבר)", pWarn, setPWarn, pCap, setPCap, pHard, setPHard, "5")}
      {box("כל ריצה (מנהל + עובדים)", rWarn, setRWarn, rCap, setRCap, rHard, setRHard, "2")}
      <p className="text-xs text-muted-foreground">התראה היא הודעה בצ'אט בלבד והעבודה ממשיכה. תקרה עם סימון עצירה חוסמת את ההמשך עד שתעלה אותה. כשלא סימנת עצירה, התקרה היא יעד להתראה בלבד. מגבלת הגנה מלולאות: עד {calls} קריאות למודל בריצה.</p>
      <button onClick={() => void save()} disabled={saving} className="min-h-11 rounded-lg bg-primary font-medium text-primary-foreground disabled:opacity-50">{saving ? "שומר…" : "שמור תקציב"}</button>
    </div>
  );
}

function BudgetSheet({ gid, onClose }: { gid: string; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-end bg-black/60 md:items-center md:justify-center" onClick={onClose}>
      <div className="max-h-[88dvh] w-full touch-pan-y overflow-y-auto overscroll-contain rounded-t-2xl border border-border bg-background p-4 md:max-w-lg md:rounded-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-center justify-between"><div className="font-medium">תקציב והתראות</div><button onClick={onClose} aria-label="סגור" className="grid size-9 place-items-center rounded-full"><X className="size-4" /></button></div>
        <BudgetForm gid={gid} onSaved={onClose} />
      </div>
    </div>
  );
}

const PERSONAS: { name: string; desc: string }[] = [
  { name: "משתמש חדש", desc: "A brand new user who has never seen this product, does not know what it is, and tries to understand it and get started." },
  { name: "חסר סבלנות", desc: "An impatient user who wants results fast, skips instructions, taps quickly, and gives up if something is slow or unclear." },
  { name: "לא טכנולוגי", desc: "A non-technical user over 55 who is uncomfortable with apps: needs clear labels, gets lost with icon-only buttons, and is afraid of making mistakes." },
  { name: "חשדן", desc: "A skeptical user who cares about privacy and trust: reads what data is requested and hesitates before signing up or paying." },
  { name: "ראייה חלשה", desc: "A user with low vision who uses large text: notices tiny text, low contrast, and touch targets that are too small." },
];

function UserTestSheet({ gid, onClose, onStarted }: { gid: string; onClose: () => void; onStarted: () => void }) {
  const [url, setUrl] = useState("");
  const [goal, setGoal] = useState("");
  const [sel, setSel] = useState<string[]>(PERSONAS.slice(0, 3).map((x) => x.name));
  const [custom, setCustom] = useState<{ name: string; desc: string }[]>([]);
  const [cn1, setCn1] = useState("");
  const [cd1, setCd1] = useState("");
  const [busy1, setBusy1] = useState(false);
  const all = [...PERSONAS, ...custom];
  const toggle = (n: string) => setSel((p) => (p.includes(n) ? p.filter((x) => x !== n) : p.length >= 4 ? p : [...p, n]));
  const addCustom = () => {
    const n = cn1.trim().slice(0, 30), d = cd1.trim().slice(0, 400);
    if (!n || !d || all.some((x) => x.name === n)) return;
    setCustom((p) => [...p, { name: n, desc: d }]); setSel((p) => (p.length >= 4 ? p : [...p, n])); setCn1(""); setCd1("");
  };
  const go = async () => {
    const u = /^https?:\/\//i.test(url.trim()) ? url.trim() : `https://${url.trim()}`;
    setBusy1(true);
    try {
      await startUserTest(gid, { url: u, goal: goal.trim() || undefined, personas: all.filter((x) => sel.includes(x.name)) });
      toast.success("הבדיקה התחילה. עקוב אחרי הצ'אט והדפדפן");
      onStarted(); onClose();
    } catch (e) { toast.error(e instanceof Error ? e.message : "שגיאה"); }
    finally { setBusy1(false); }
  };
  return (
    <div className="fixed inset-0 z-50 flex items-end bg-black/60 md:items-center md:justify-center" onClick={onClose}>
      <div className="max-h-[88dvh] w-full touch-pan-y overflow-y-auto overscroll-contain rounded-t-2xl border border-border bg-background p-4 md:max-w-lg md:rounded-2xl" onClick={(e) => e.stopPropagation()} style={{ paddingBottom: "max(16px, env(safe-area-inset-bottom, 0px))" }}>
        <div className="mb-3 flex items-center justify-between"><div className="font-medium">בדיקת משתמשים</div><button onClick={onClose} aria-label="סגור" className="grid size-9 place-items-center rounded-full"><X className="size-5" /></button></div>
        <div className="flex flex-col gap-3">
          <input dir="ltr" className={field} placeholder="כתובת האתר, למשל example.com" value={url} onChange={(e) => setUrl(e.target.value)} />
          <input className={field} placeholder="מטרה (לא חובה): מה המשתמש מנסה לעשות" value={goal} onChange={(e) => setGoal(e.target.value)} />
          <div>
            <div className="mb-1 text-xs text-muted-foreground">דמויות (עד 4) · בדיקה במסך של טלפון</div>
            <div className="flex flex-wrap gap-1.5">
              {all.map((x) => (<button key={x.name} onClick={() => toggle(x.name)} className={cn("min-h-9 rounded-full border px-3 text-sm", sel.includes(x.name) ? "border-primary bg-primary/10" : "border-border")}>{x.name}</button>))}
            </div>
          </div>
          <details className="rounded-lg border border-border p-2">
            <summary className="min-h-8 cursor-pointer text-sm">הוסף דמות משלך</summary>
            <div className="mt-2 flex flex-col gap-2">
              <input className={field} placeholder="שם הדמות, למשל: הורה עסוק" value={cn1} onChange={(e) => setCn1(e.target.value)} />
              <textarea className={area} rows={2} placeholder="תאר אותה: מי היא, מה חשוב לה, מה מעצבן אותה" value={cd1} onChange={(e) => setCd1(e.target.value)} />
              <button onClick={addCustom} className="min-h-10 rounded-lg border border-border text-sm">הוסף</button>
            </div>
          </details>
          <p className="text-xs text-muted-foreground">כל דמות רצה במקביל ועולה כסף (העלות מוצגת בפס העלויות). בסוף המנהל כותב דוח משותף לצ'אט, ובעיות נשמרות ככרטיסים בטאב "בעיות".</p>
          <button onClick={() => void go()} disabled={busy1 || !url.trim() || sel.length === 0} className="min-h-12 rounded-lg bg-primary font-medium text-primary-foreground disabled:opacity-50">{busy1 ? "מתחיל…" : `התחל בדיקה (${sel.length} דמויות)`}</button>
        </div>
      </div>
    </div>
  );
}

function Replay({ frames, name, onClose }: { frames: { t: string; img: string; at: number }[]; name: string; onClose: () => void }) {
  const [i, setI] = useState(0);
  const [play, setPlay] = useState(true);
  const [fast, setFast] = useState(false);
  useEffect(() => {
    if (!play) return;
    const t = setTimeout(() => { if (i >= frames.length - 1) setPlay(false); else setI(i + 1); }, fast ? 700 : 1500);
    return () => clearTimeout(t);
  }, [play, i, fast, frames.length]);
  const f = frames[Math.min(i, frames.length - 1)];
  if (!f) return null;
  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black/95 p-3 text-white" style={{ paddingBottom: "max(12px, env(safe-area-inset-bottom, 0px))" }}>
      <div className="mb-2 flex items-center justify-between"><div className="text-sm">הקלטה · {name} · {i + 1}/{frames.length}</div><button onClick={onClose} aria-label="סגור" className="grid size-10 place-items-center rounded-full"><X className="size-5" /></button></div>
      <div className="grid min-h-0 flex-1 place-items-center"><img src={teamShotUrl(f.img)} alt="" className="max-h-full max-w-full rounded-lg object-contain" /></div>
      <div className="mt-2 min-h-10 text-center text-sm">{f.t} <span className="text-xs opacity-60">· {fmt(f.at)}</span></div>
      <input type="range" min={0} max={frames.length - 1} value={i} onChange={(e) => { setI(Number(e.target.value)); setPlay(false); }} className="mt-1 w-full" dir="ltr" />
      <div className="mt-2 flex gap-2">
        <button onClick={() => { if (i >= frames.length - 1) setI(0); setPlay((v) => !v); }} className="min-h-11 flex-1 rounded-lg bg-white/15 text-sm font-medium">{play ? "עצור" : "נגן"}</button>
        <button onClick={() => { setPlay(false); setI((v) => Math.max(0, v - 1)); }} className="min-h-11 rounded-lg bg-white/15 px-4 text-sm">הקודם</button>
        <button onClick={() => { setPlay(false); setI((v) => Math.min(frames.length - 1, v + 1)); }} className="min-h-11 rounded-lg bg-white/15 px-4 text-sm">הבא</button>
        <button onClick={() => setFast((v) => !v)} className="min-h-11 rounded-lg bg-white/15 px-4 text-sm">{fast ? "x2" : "x1"}</button>
      </div>
    </div>
  );
}

function Rich({ t }: { t: string }) {
  const inline = (x: string) => x.split(/(\*\*[^*]+\*\*)/g).map((p, i) => (p.length > 4 && p.startsWith("**") && p.endsWith("**") ? <strong key={i}>{p.slice(2, -2)}</strong> : p.replace(/\*\*/g, "")));
  return (
    <>
      {t.split("\n").map((ln, i) => {
        const h = ln.replace(/^\s*#{1,6}\s+/, "");
        const b = /^\s*[*-]\s+(.*)$/.exec(h);
        if (b) return <div key={i} className="flex gap-1.5 ps-1"><span>•</span><span className="min-w-0 flex-1">{inline(b[1] ?? "")}</span></div>;
        return h.trim() ? <div key={i}>{inline(h)}</div> : <div key={i} className="h-1.5" />;
      })}
    </>
  );
}

function BrowserPanel({ items, candidates }: { items: { who?: string | undefined; t: string; img?: string | undefined; at: number }[]; candidates: { id: string; name: string }[] }) {
  const shots = items.filter((m) => m.img);
  const last = shots[shots.length - 1];
  const [chosen, setChosen] = useState<string | null>(null);
  const [live, setLive] = useState<{ active: boolean; url: string; busy: boolean } | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [big, setBig] = useState(false);
  const [replay, setReplay] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => { if (typeof window !== "undefined" && window.matchMedia("(min-width: 768px)").matches) setOpen(true); }, []);
  const botId = chosen ?? candidates.find((c) => c.name === last?.who)?.id ?? candidates[0]?.id ?? "";

  useEffect(() => {
    if (!botId) return;
    let stop = false;
    const tick = async () => {
      try { const i = await getLiveInfo(botId); if (!stop) setLive(i); } catch { if (!stop) setLive(null); }
    };
    void tick();
    const t = setInterval(() => void tick(), 2500);
    return () => { stop = true; clearInterval(t); };
  }, [botId]);

  const cur = shots.find((m) => m.img === sel) ?? last;
  const name = candidates.find((c) => c.id === botId)?.name ?? "";
  return (
    <div className="shrink-0 border-b border-border p-2 md:order-last md:w-[26rem] md:overflow-y-auto md:border-b-0 md:border-s">
      <div className="mb-1 flex items-center justify-between gap-2 text-xs">
        {candidates.length > 1 ? (
          <select value={botId} onChange={(e) => setChosen(e.target.value)} className="min-h-8 min-w-0 flex-1 rounded border border-border bg-background px-1 text-xs">
            {candidates.map((c) => (<option key={c.id} value={c.id}>דפדפן · {c.name}</option>))}
          </select>
        ) : (<span className="min-w-0 truncate font-medium">דפדפן · {name}</span>)}
        {live?.active && <span className="flex shrink-0 items-center gap-1 text-emerald-400"><span className="size-2 animate-pulse rounded-full bg-emerald-400" /> חי</span>}
        {shots.some((m) => m.who === name) && <button onClick={() => setReplay(true)} className="shrink-0 text-primary underline">▶ הקלטה</button>}
        <button onClick={() => setOpen((v) => !v)} className="shrink-0 text-muted-foreground underline">{open ? "הסתר" : "הצג"}</button>
      </div>
      {!open && cur?.img && (
        <button onClick={() => setOpen(true)} className="flex w-full items-center gap-2 text-start" aria-label="הצג דפדפן">
          <img src={teamShotUrl(cur.img)} alt="" className="h-9 w-12 shrink-0 rounded border border-border object-cover object-top" />
          <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{cur.t}</span>
        </button>
      )}
      {open && (
      <div className="max-h-[42dvh] overflow-y-auto overscroll-contain md:max-h-none">
      {botId && live?.active && <LiveScreen id={botId} url={live.url} busy={live.busy} onClosed={() => setLive(null)} />}
      {open && !live?.active && (
        <>
          {cur?.img ? (
            <>
              <button onClick={() => setBig(true)} className="block w-full overflow-hidden rounded-lg border border-border bg-muted" aria-label="הגדל">
                <img src={teamShotUrl(cur.img)} alt="הדפדפן של הבוט" className="max-h-[22vh] w-full object-contain object-top md:max-h-[55vh]" />
              </button>
              <div className="mt-1 truncate text-xs text-muted-foreground">{cur.t} · {fmt(cur.at)}</div>
              <div className="mt-2 flex gap-1.5 overflow-x-auto">
                {shots.slice(-8).map((m) => (
                  <button key={m.img} onClick={() => setSel(m.img === last?.img ? null : m.img ?? null)} className={cn("h-10 w-14 shrink-0 overflow-hidden rounded border", m.img === cur.img ? "border-primary" : "border-border opacity-70")}>
                    <img src={teamShotUrl(m.img!)} alt="" className="size-full object-cover object-top" loading="lazy" />
                  </button>
                ))}
              </div>
            </>
          ) : (
            <div className="rounded-lg border border-dashed border-border p-3 text-center text-xs text-muted-foreground">הדפדפן יופיע כאן כשהבוט יפתח אתר</div>
          )}
          {botId && <GoBar id={botId} onGo={() => setLive({ active: true, url: "", busy: false })} />}
          <p className="mt-1 text-[11px] text-muted-foreground">הדפדפן נסגר לבד כ-10 דקות אחרי הפעולה האחרונה.</p>
        </>
      )}
      </div>
      )}
      {replay && <Replay name={name} frames={shots.filter((m) => m.who === name).slice(-60).map((m) => ({ t: m.t, img: m.img as string, at: m.at }))} onClose={() => setReplay(false)} />}
      {big && cur?.img && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/80 p-3" onClick={() => setBig(false)}>
          <img src={teamShotUrl(cur.img)} alt="הדפדפן של הבוט" className="max-h-full max-w-full rounded-lg" />
        </div>
      )}
    </div>
  );
}

function GoBar({ id, onGo }: { id: string; onGo: () => void }) {
  const [url, setUrl] = useState("https://");
  const [busy, setBusy] = useState(false);
  const go = async () => {
    if (busy || !/^https?:\/\/\S+/.test(url.trim())) { toast.error("כתובת לא תקינה"); return; }
    setBusy(true);
    try { await liveInput(id, { type: "goto", url: url.trim() }); onGo(); }
    catch (e) { toast.error(e instanceof Error ? e.message : "הפתיחה נכשלה"); }
    finally { setBusy(false); }
  };
  return (
    <div className="mt-2 flex gap-1.5">
      <input dir="ltr" className={cn(field, "min-h-9 flex-1 text-sm")} value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void go(); }} />
      <button onClick={go} disabled={busy} className="min-h-9 rounded-lg border border-border px-3 text-sm disabled:opacity-50">{busy ? <Loader2 className="size-4 animate-spin" /> : "פתח"}</button>
    </div>
  );
}

function LiveScreen({ id, url, busy, onClosed }: { id: string; url: string; busy: boolean; onClosed: () => void }) {
  const [src, setSrc] = useState("");
  const [text, setText] = useState("");
  const [addr, setAddr] = useState("");
  const [ar, setAr] = useState(1100 / 760);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let stop = false;
    const load = () => {
      const im = new Image();
      im.onload = () => { if (stop) return; setSrc(im.src); timer.current = setTimeout(load, 700); };
      im.onerror = () => { if (!stop) timer.current = setTimeout(load, 2000); };
      im.src = `${liveFrameUrl(id)}?t=${Date.now()}`;
    };
    load();
    return () => { stop = true; if (timer.current) clearTimeout(timer.current); };
  }, [id]);

  const send = async (p: Parameters<typeof liveInput>[1]) => {
    try { await liveInput(id, p); } catch (e) { toast.error(e instanceof Error ? e.message : "הפעולה נכשלה"); }
  };
  const onClick = (e: RMouseEvent<HTMLImageElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    void send({ type: "click", x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height });
  };
  const close = async () => { try { await liveClose(id); } catch { /* ignore */ } onClosed(); };
  const btn = "min-h-9 rounded-lg border border-border px-2 text-xs";

  return (
    <div>
      <div className="relative mx-auto overflow-hidden rounded-lg border border-border bg-muted" style={{ maxWidth: ar < 1 ? `calc(48dvh * ${ar})` : undefined }}>
        {src ? <img src={src} alt="הדפדפן החי" onClick={onClick} onLoad={(e) => { const i = e.currentTarget; if (i.naturalWidth && i.naturalHeight) setAr(i.naturalWidth / i.naturalHeight); }} style={{ aspectRatio: String(ar) }} className="block w-full cursor-crosshair select-none object-fill" draggable={false} /> : <div className="grid aspect-[1100/760] place-items-center"><Loader2 className="size-5 animate-spin text-muted-foreground" /></div>}
        {busy && <span className="absolute start-2 top-2 rounded bg-black/60 px-2 py-0.5 text-[11px] text-white">הבוט עובד כאן</span>}
      </div>
      <div className="mt-1 truncate text-left text-[11px] text-muted-foreground" dir="ltr">{url}</div>
      <div className="mt-2 flex gap-1.5">
        <input className={cn(field, "min-h-9 flex-1 text-sm")} placeholder="הקלד טקסט בשדה שנבחר" value={text} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { void send({ type: "text", text, submit: true }); setText(""); } }} />
        <button className={btn} onClick={() => { if (text) { void send({ type: "text", text }); setText(""); } }}>הקלד</button>
      </div>
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        <button className={btn} onClick={() => send({ type: "key", key: "Enter" })}>Enter</button>
        <button className={btn} onClick={() => send({ type: "key", key: "Tab" })}>Tab</button>
        <button className={btn} onClick={() => send({ type: "key", key: "Escape" })}>Esc</button>
        <button className={btn} onClick={() => send({ type: "key", key: "Backspace" })}>⌫</button>
        <button className={btn} onClick={() => send({ type: "scroll", dy: -500 })}>גלול למעלה</button>
        <button className={btn} onClick={() => send({ type: "scroll", dy: 500 })}>גלול למטה</button>
        <button className={cn(btn, "text-destructive")} onClick={close}>סגור דפדפן</button>
      </div>
      <div className="mt-1.5 flex gap-1.5">
        <input dir="ltr" className={cn(field, "min-h-9 flex-1 text-sm")} placeholder="https://…" value={addr} onChange={(e) => setAddr(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && addr.trim()) { void send({ type: "goto", url: addr.trim() }); setAddr(""); } }} />
        <button className={btn} onClick={() => { if (addr.trim()) { void send({ type: "goto", url: addr.trim() }); setAddr(""); } }}>עבור</button>
      </div>
    </div>
  );
}

// ---------- activity of everyone ----------
function IssuesPane({ issues, onChanged, onBig }: { issues: TIssue[]; onChanged: () => void; onBig: (id: string) => void }) {
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const shown = issues.filter((x) => all || x.st === "new");
  const sevCls = { high: "bg-destructive/15 text-destructive", medium: "bg-amber-500/15 text-amber-500", low: "bg-muted text-muted-foreground" } as const;
  const sevLbl = { high: "גבוהה", medium: "בינונית", low: "נמוכה" } as const;
  const copy = async (it: TIssue) => {
    try { await navigator.clipboard.writeText(it.prompt); toast.success("הפרומט הועתק"); }
    catch { setOpen(it.id); toast.info("סמן את הפרומט והעתק ידנית"); }
  };
  const st = async (it: TIssue, v: TIssue["st"]) => { try { await setIssueStatus(it.id, v); onChanged(); } catch (e) { toast.error(e instanceof Error ? e.message : "שגיאה"); } };
  const del = async (it: TIssue) => { try { await deleteIssue(it.id); onChanged(); } catch (e) { toast.error(e instanceof Error ? e.message : "שגיאה"); } };
  return (
    <div className="min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain px-3 pb-24 pt-2">
      <label className="mb-2 flex min-h-9 items-center gap-2 text-xs text-muted-foreground"><input type="checkbox" className="size-4" checked={all} onChange={(e) => setAll(e.target.checked)} />הצג גם טופלו והתעלמתי</label>
      {shown.length === 0 && <p className="py-10 text-center text-sm text-muted-foreground">אין בעיות פתוחות. כשבוט בודק ימצא בעיה באתר, יופיע כאן כרטיס עם פרומט מוכן לתיקון.</p>}
      <div className="flex flex-col gap-3">
        {shown.map((it) => (
          <div key={it.id} className={cn("rounded-xl border border-border bg-card p-3", it.st !== "new" && "opacity-60")}>
            <div className="flex items-start gap-2">
              <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px]", sevCls[it.sev])}>{sevLbl[it.sev]}</span>
              <div className="min-w-0 flex-1 font-medium">{it.title}</div>
            </div>
            <div className="mt-1 text-xs text-muted-foreground">{it.bot} · {new Date(it.at).toLocaleString("he-IL", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}{it.device ? ` · ${it.device}` : ""}</div>
            {it.page && <div className="mt-1 truncate text-xs text-muted-foreground" dir="ltr">{it.page}</div>}
            {it.img && <button onClick={() => onBig(it.img)} className="mt-2 overflow-hidden rounded border border-border"><img src={teamShotUrl(it.img)} alt="" loading="lazy" className="h-20 w-auto" /></button>}
            {(it.steps || it.expected || it.actual) && (
              <div className="mt-2 space-y-1 text-sm">
                {it.steps && <div><span className="text-xs text-muted-foreground">צעדים: </span><span className="whitespace-pre-wrap">{it.steps}</span></div>}
                {it.expected && <div><span className="text-xs text-muted-foreground">צריך להיות: </span>{it.expected}</div>}
                {it.actual && <div><span className="text-xs text-muted-foreground">קורה: </span>{it.actual}</div>}
              </div>
            )}
            {open === it.id && <textarea readOnly rows={5} value={it.prompt} onFocus={(e) => e.currentTarget.select()} className="mt-2 w-full rounded-lg border border-border bg-background p-2 text-sm" />}
            <div className="mt-3 flex flex-wrap gap-2">
              <button onClick={() => void copy(it)} className="min-h-10 flex-1 rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground">העתק פרומט</button>
              <button onClick={() => setOpen(open === it.id ? null : it.id)} className="min-h-10 rounded-lg border border-border px-3 text-sm">{open === it.id ? "הסתר" : "הצג"}</button>
              {it.st === "new" ? (<>
                <button onClick={() => void st(it, "done")} className="min-h-10 rounded-lg border border-border px-3 text-sm">טופל</button>
                <button onClick={() => void st(it, "ignored")} className="min-h-10 rounded-lg border border-border px-3 text-sm">התעלם</button>
              </>) : (
                <button onClick={() => void st(it, "new")} className="min-h-10 rounded-lg border border-border px-3 text-sm">פתח מחדש</button>
              )}
              <button onClick={() => void del(it)} aria-label="מחק" className="grid min-h-10 place-items-center rounded-lg border border-destructive/50 px-3 text-destructive"><Trash2 className="size-4" /></button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function ActivityScreen({ onBack, onOpenBot }: { onBack: () => void; onOpenBot: (id: string) => void }) {
  const [bots, setBots] = useState<TActBot[]>([]);
  const [act, setAct] = useState<TActEntry[]>([]);
  const [filter, setFilter] = useState<string | null>(null);
  const [big, setBig] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [tab, setTab] = useState<"act" | "issues">("act");
  const [issues, setIssues] = useState<TIssue[]>([]);
  const since = useRef(0);

  useEffect(() => {
    let stop = false;
    const tick = async () => {
      try {
        const r = await getActivity(since.current);
        if (stop) return;
        setBots(r.bots);
        if (r.act.length) {
          since.current = Math.max(since.current, ...r.act.map((x) => x.at));
          setAct((prev) => {
            const seen = new Set(prev.map((x) => `${x.at}|${x.id}|${x.k}|${x.t}`));
            const add = r.act.filter((x) => !seen.has(`${x.at}|${x.id}|${x.k}|${x.t}`));
            return [...prev, ...add].slice(-500);
          });
        }
        setLoaded(true);
      } catch { /* keep */ }
      try { const is = await getIssues(); if (!stop) setIssues(is); } catch { /* keep */ }
    };
    void tick();
    const t = setInterval(() => void tick(), 2500);
    return () => { stop = true; clearInterval(t); };
  }, []);

  const total = bots.reduce((a, b) => a + (b.cost || 0), 0);
  const list = (filter ? act.filter((x) => x.id === filter) : act).slice().reverse();
  const botOf = (id: string) => bots.find((b) => b.id === id);
  const hms = (at: number) => new Date(at).toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

  return (
    <div className="mx-auto flex h-full min-h-0 w-full max-w-3xl flex-col">
      <div className="flex items-center gap-3 border-b border-border px-3 py-2">
        <button onClick={onBack} aria-label="חזרה" className="grid size-10 place-items-center rounded-full"><ArrowRight className="size-5" /></button>
        <div className="min-w-0 flex-1"><div className="font-medium">פעילות הצוות</div><div className="text-xs text-muted-foreground">עלות מצטברת ${total.toFixed(3)} · מתעדכן אוטומטית</div></div>
      </div>
      <div className="flex gap-2 border-b border-border p-2">
        <button onClick={() => setTab("act")} className={cn("min-h-10 flex-1 rounded-lg border text-sm", tab === "act" ? "border-primary bg-primary/10 font-medium" : "border-border")}>פעילות</button>
        <button onClick={() => setTab("issues")} className={cn("min-h-10 flex-1 rounded-lg border text-sm", tab === "issues" ? "border-primary bg-primary/10 font-medium" : "border-border")}>בעיות{issues.filter((x) => x.st === "new").length ? ` (${issues.filter((x) => x.st === "new").length})` : ""}</button>
      </div>
      {tab === "issues" && <IssuesPane issues={issues} onChanged={async () => { try { setIssues(await getIssues()); } catch { /* keep */ } }} onBig={setBig} />}
      {tab === "act" && (<>
      <div className="flex gap-2 overflow-x-auto border-b border-border p-2">
        {bots.map((b) => (
          <button key={b.id} onClick={() => onOpenBot(b.id)} className="flex w-44 shrink-0 items-center gap-2 rounded-lg border border-border p-2 text-start">
            <Avatar look={b.look} status={b.status} size={36} />
            <div className="min-w-0">
              <div className="truncate text-sm font-medium">{b.name}</div>
              <div className={cn("text-xs", ST[b.status].chip)}>{ST[b.status].label}{b.live ? " · דפדפן פתוח" : ""}</div>
              <div className="truncate text-[11px] text-muted-foreground">{busy(b.status) && b.task ? b.task : `$${(b.cost || 0).toFixed(3)}`}</div>
            </div>
          </button>
        ))}
      </div>
      <div className="flex gap-1.5 overflow-x-auto px-2 py-2">
        <button onClick={() => setFilter(null)} className={cn("min-h-8 shrink-0 rounded-full border px-3 text-xs", !filter ? "border-primary bg-primary/10" : "border-border")}>הכול</button>
        {bots.map((b) => (<button key={b.id} onClick={() => setFilter(filter === b.id ? null : b.id)} className={cn("min-h-8 shrink-0 rounded-full border px-3 text-xs", filter === b.id ? "border-primary bg-primary/10" : "border-border")}>{b.name}</button>))}
      </div>
      <div className="min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain px-3 pb-24">
        {!loaded && <div className="flex justify-center p-8"><Loader2 className="size-5 animate-spin text-muted-foreground" /></div>}
        {loaded && list.length === 0 && <p className="py-10 text-center text-sm text-muted-foreground">אין פעילות עדיין. כל הודעה, פעולה בדפדפן, האצלה וסיום יופיעו כאן.</p>}
        <div className="flex flex-col">
          {list.map((x, i) => {
            const b = botOf(x.id);
            return (
              <div key={`${x.at}-${i}`} className="flex gap-2 border-b border-border/40 py-2">
                <div className="w-14 shrink-0 text-[11px] text-muted-foreground" dir="ltr">{hms(x.at)}</div>
                {b ? <Avatar look={b.look} size={24} /> : <div className="size-6 shrink-0" />}
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium">{x.who}{x.k === "me" ? " · קיבל הודעה" : x.k === "bot" ? " · ענה" : ""}</div>
                  <div className={cn("whitespace-pre-wrap break-words text-sm", x.k === "ev" ? "text-muted-foreground" : "")}>{x.t}</div>
                  {x.img && <button onClick={() => setBig(x.img ?? null)} className="mt-1 overflow-hidden rounded border border-border"><img src={teamShotUrl(x.img)} alt="" loading="lazy" className="h-16 w-auto" /></button>}
                </div>
              </div>
            );
          })}
        </div>
      </div>
      </>)}
      {big && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/80 p-3" onClick={() => setBig(null)}>
          <img src={teamShotUrl(big)} alt="" className="max-h-full max-w-full rounded-lg" />
        </div>
      )}
    </div>
  );
}

// A chart sent by the chart_levels tool: shown inline in the chat (tap to enlarge). Browser screenshots keep their small pill + browser panel.
const isChartMsg = (t: string) => t.startsWith("גרף ") && !t.startsWith("גרף נכשל");
function ChartCard({ t, img, at, who }: { t: string; img: string; at: number; who?: string | undefined }) {
  const [big, setBig] = useState(false);
  const [head, ...rest] = t.split("\n");
  return (
    <div className="w-full max-w-[96%] self-center overflow-hidden rounded-2xl border border-border bg-card">
      <button onClick={() => setBig(true)} className="block w-full bg-muted" aria-label="הגדל גרף">
        <img src={teamShotUrl(img)} alt={head} loading="lazy" className="max-h-72 w-full object-contain" />
      </button>
      <div className="px-3 py-2 text-xs">
        <div className="font-medium">{who ? `${who}: ` : ""}{head} · {fmt(at)}</div>
        {rest.length > 0 && <div className="mt-1 whitespace-pre-wrap break-words text-muted-foreground">{rest.join("\n")}</div>}
      </div>
      {big && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/80 p-3" onClick={() => setBig(false)}>
          <img src={teamShotUrl(img)} alt={head} className="max-h-full max-w-full rounded-lg" />
        </div>
      )}
    </div>
  );
}
