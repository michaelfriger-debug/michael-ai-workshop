import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ArrowRight, Building2, Globe, Loader2, Plus, Send, Trash2, User, Users } from "lucide-react";
import { PageHeader } from "@/components/app/PageHeader";
import {
  addGroupBot, chatBotGroup, clearBotGroup, createBotGroup, deleteBotGroup, deleteGroupBot, getBotGroup, listBotGroups, patchBotGroup, patchGroupBot,
  type BotGroup, type BotGroupSummary, type GroupBot, type NewGroupBot,
} from "@/lib/api";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/groups")({
  head: () => ({ meta: [{ title: "חברות בוטים · Michael AI" }, { name: "description", content: "חברות של בוטים עם זיכרון קבוע" }] }),
  component: GroupsPage,
});

const usd = (n: number) => `$${n < 0.1 ? n.toFixed(3) : n.toFixed(2)}`;
const field = "min-h-11 rounded-lg border border-border bg-background px-3 text-base outline-none focus:ring-1 focus:ring-ring";
const area = "w-full resize-y rounded-lg border border-border bg-background px-3 py-2 text-base outline-none focus:ring-1 focus:ring-ring";

const DEPTS = ["הנהלה", "שיווק", "מכירות", "תמיכה", "מוצר", "תפעול", "כספים"];
const CEO_ROLE = "אתה המנהל הראשי. אתה מקבל משימות מהבעלים, מפרק אותן, מעביר לכפופים הישירים שלך, ומחזיר תשובה מסכמת עם המלצה אחת ברורה.";

// boss = index of the manager in the same array (-1 = reports to the owner)
const TEAM5: NewGroupBot[] = [
  { name: "מנכ״ל", role: CEO_ROLE, web: false, dept: "הנהלה", boss: -1 },
  { name: "שיווק ומכירות", role: "אתה אחראי על שיווק, תוכן, קמפיינים, לקוחות פוטנציאליים ומכירות.", web: true, dept: "שיווק", boss: 0 },
  { name: "תמיכה ושירות", role: "אתה אחראי על שירות לקוחות: פניות, שאלות נפוצות ושביעות רצון.", web: false, dept: "תמיכה", boss: 0 },
  { name: "מוצר ופיתוח", role: "אתה אחראי על המוצר: דרישות, תכונות וסדרי עדיפויות.", web: false, dept: "מוצר", boss: 0 },
  { name: "תפעול וכספים", role: "אתה אחראי על תפעול, תמחור, עלויות ותזרים.", web: false, dept: "תפעול", boss: 0 },
];

interface Preset { key: string; label: string; name: string; context: string; bots: NewGroupBot[] }
const PRESETS: Preset[] = [
  {
    key: "droppy", label: "Droppy", name: "Droppy",
    context: "Droppy (droppy.co.il) היא מערכת SaaS לניהול משלוחים לשליחים בישראל, ממוצבת כ\"המעגל הישראלי\": עברית ו-RTL, דיוק בכתובות בעברית, תמחור ישראלי ותמיכה אישית. כרגע חינמית, בלי משתמשים פעילים. השליחים היעד משתמשים היום ב-Circuit. יש סידור מסלול, התראות פנייה חכמות, הוכחת מסירה ועוזר קולי בפיתוח. הבעלים: מיכאל. פועלים בקצרה, בעברית ובצעדים קטנים.",
    bots: [
      { name: "מנכ״ל Droppy", role: CEO_ROLE, web: false, dept: "הנהלה", boss: -1 },
      { name: "מנהל שיווק", role: "אתה מנהל השיווק: משיג שליחים ראשונים, מחלק מחקר ותוכן לכפופים שלך ומחזיר תוכנית.", web: false, dept: "שיווק", boss: 0 },
      { name: "גיוס שליחים", role: "אתה מוצא קהילות וקבוצות שליחים, מנסח פניות ותוכנית שגרירים, ובודק למה שליחים נשארים ב-Circuit.", web: true, dept: "שיווק", boss: 1 },
      { name: "מתחרים ושוק", role: "אתה חוקר את Circuit ומתחרים אחרים: מחירים, יתרונות וחולשות, ומציע בידול ישראלי.", web: true, dept: "שיווק", boss: 1 },
      { name: "מנהל מוצר", role: "אתה מתרגם בעיות של שליחים לתכונות, קובע עדיפויות וכותב פרומטים קצרים ל-Lovable בקבוצות קטנות לפי רמת סיכון.", web: false, dept: "מוצר", boss: 0 },
      { name: "תמיכה ותוכן", role: "אתה כותב שאלות נפוצות, מדריכים קצרים והודעות לוואטסאפ, ועונה לשליחים בעברית פשוטה.", web: false, dept: "תמיכה", boss: 0 },
    ],
  },
  {
    key: "nightly", label: "לילה קלאב", name: "לילה קלאב",
    context: "לילה קלאב (Nightly, laylaclub.app) היא מועדון/בר וירטואלי למובייל: אנשים אמיתיים יושבים ליד שולחנות, צ'אט חדר וצ'אט פרטי, אירועים מתוזמנים עם מארח אנושי. אין משתמשים מזויפים. בונים עם Lovable ו-Supabase עצמאי, בלי תקציב גדול, אווטרים תלת-ממדיים ומארחת AI בשם מיה. קהל ישראלי. עכשיו בשלב בדיקות עם חברים.",
    bots: [
      { name: "מנכ״ל לילה קלאב", role: CEO_ROLE, web: false, dept: "הנהלה", boss: -1 },
      { name: "קהילה ואירועים", role: "אתה מתכנן אירועי ערב: נושאים, מארחים והזמנות, בלי להמציא פעילות או משתמשים.", web: true, dept: "קהילה", boss: 0 },
      { name: "שיווק", role: "אתה אחראי על קמפיינים ותוכן לרשתות לקהל ישראלי צעיר ללא תקציב.", web: true, dept: "שיווק", boss: 0 },
      { name: "מוצר ו-UX", role: "אתה מנהל המוצר: חוויית מובייל, חדר, אווטרים ופרטיות, וכותב פרומטים קצרים ל-Lovable.", web: false, dept: "מוצר", boss: 0 },
      { name: "מיה - תסריטים", role: "אתה כותב את האישיות והתסריטים של מיה, המארחת בעברית טבעית. היא תמיד מסומנת כ-AI.", web: false, dept: "מוצר", boss: 3 },
    ],
  },
  {
    key: "ivrit", label: "ivrit4ru", name: "ivrit4ru",
    context: "ivrit4ru.app היא אפליקציה ללימוד עברית לדוברי רוסית (React, Lovable, Supabase). 14 רמות אוצר מילים, כרטיסיות, מורה AI בשם מאיה, הקראה, מצב אורח. השגת משתמשים דרך קבוצות פייסבוק בשפה הרוסית. נגישות ת״י 5568.",
    bots: [
      { name: "מנכ״ל ivrit4ru", role: CEO_ROLE, web: false, dept: "הנהלה", boss: -1 },
      { name: "שיווק ברוסית", role: "אתה כותב פוסטים והודעות ברוסית לקבוצות פייסבוק של דוברי רוסית בישראל, ומציע רעיונות לסרטונים.", web: true, dept: "שיווק", boss: 0 },
      { name: "תוכן ופדגוגיה", role: "אתה מתכנן שיעורים, מילים ודקדוק לדוברי רוסית בסדר לימוד הגיוני.", web: false, dept: "תוכן", boss: 0 },
      { name: "מוצר", role: "אתה מנהל המוצר: שימור, מצב אורח, וכתיבת פרומטים קצרים ל-Lovable.", web: false, dept: "מוצר", boss: 0 },
      { name: "SEO ואנליטיקה", role: "אתה אחראי על SEO, דפי נחיתה ובדיקת נתוני כניסה והמרה.", web: true, dept: "שיווק", boss: 1 },
    ],
  },
];
const SOLO: NewGroupBot[] = [{ name: "עוזר", role: "אתה עוזר אישי ומומחה בתחום שהוגדר לך. ענה בעברית, בקצרה ובדיוק.", web: true, dept: "", boss: -1 }];

// ---- small shared helpers ----
function DeptInput({ value, onChange, list }: { value: string; onChange: (v: string) => void; list: string[] }) {
  const id = "depts-" + list.length;
  return (
    <>
      <input list={id} value={value} onChange={(e) => onChange(e.target.value)} placeholder="מחלקה" aria-label="מחלקה" className={cn(field, "w-full text-sm")} />
      <datalist id={id}>{[...new Set([...DEPTS, ...list])].map((d) => <option key={d} value={d} />)}</datalist>
    </>
  );
}

function GroupsPage() {
  const [groups, setGroups] = useState<BotGroupSummary[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const load = async () => { try { setGroups(await listBotGroups()); } catch { /* ignore */ } };
  useEffect(() => { void load(); }, []);

  if (creating) return <CreateGroup onCancel={() => setCreating(false)} onDone={(id) => { setCreating(false); setOpenId(id); void load(); }} />;
  if (openId) return <GroupView id={openId} onBack={() => { setOpenId(null); void load(); }} />;

  return (
    <>
      <PageHeader title="חברות בוטים" />
      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl space-y-4 p-4 md:p-6">
          <div className="flex flex-wrap gap-2">
            <button onClick={() => setCreating(true)} className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary px-4 font-medium text-primary-foreground">
              <Building2 className="size-4" /> הקמת קבוצה
            </button>
            <button onClick={() => setCreating(true)} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-4 font-medium">
              <Plus className="size-4" /> הקמת בוט
            </button>
          </div>
          <p className="text-sm text-muted-foreground">אתה קובע מי מנהל את מי ובאיזו מחלקה כל בוט. נותנים משימה למנהל, והוא מפרק אותה לכפופים וחוזר אליך עם תשובה. כל בוט זוכר, ובוטים עם גלישה פותחים אתרים בדפדפן בענן.</p>
          {groups.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border p-8 text-center text-muted-foreground">עדיין אין קבוצות. הקם את הראשונה, למשל Droppy.</div>
          ) : (
            <ul className="space-y-2">
              {groups.map((g) => (
                <li key={g.id}>
                  <button onClick={() => setOpenId(g.id)} className="flex w-full items-center justify-between gap-3 rounded-xl border border-border bg-card p-4 text-start hover:bg-accent">
                    <span className="flex items-center gap-3"><Users className="size-5 text-muted-foreground" /><span className="font-medium">{g.name}</span></span>
                    <span className="text-sm text-muted-foreground">{g.bots} בוטים · {usd(g.cost)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </>
  );
}

// ---------- create ----------
function descendants(bots: NewGroupBot[], i: number): Set<number> {
  const out = new Set<number>();
  const walk = (x: number) => bots.forEach((b, j) => { if (b.boss === x && !out.has(j)) { out.add(j); walk(j); } });
  walk(i);
  return out;
}

function CreateGroup({ onCancel, onDone }: { onCancel: () => void; onDone: (id: string) => void }) {
  const [kind, setKind] = useState<"team" | "solo">("team");
  const [name, setName] = useState("");
  const [context, setContext] = useState("");
  const [bots, setBots] = useState<NewGroupBot[]>(TEAM5);
  const [busy, setBusy] = useState(false);

  const pick = (k: "team" | "solo") => { setKind(k); setBots(k === "team" ? TEAM5 : SOLO); };
  const usePreset = (p: Preset) => { setKind("team"); setName(p.name); setContext(p.context); setBots(p.bots.map((b) => ({ ...b }))); };
  const upd = (i: number, p: Partial<NewGroupBot>) => setBots((b) => b.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const remove = (i: number) => setBots((arr) => {
    const shift = (x: number) => (x < 0 ? -1 : x > i ? x - 1 : x);
    return arr.filter((_, j) => j !== i)
      .map((b) => ({ ...b, boss: shift(b.boss === i ? (arr[i].boss ?? -1) : (b.boss ?? -1)) }))
      .map((b, j) => ({ ...b, boss: b.boss === j ? -1 : b.boss }));
  });
  const add = (manager: boolean) => setBots((x) => [...x, { name: manager ? "מנהל חדש" : "עובד חדש", role: "", web: false, dept: "", boss: manager ? -1 : 0 }]);
  const depts = [...new Set(bots.map((b) => b.dept || "").filter(Boolean))];
  const reports = (i: number) => bots.filter((b) => b.boss === i).length;

  const submit = async () => {
    if (!name.trim()) return toast.error("תן שם לקבוצה");
    if (bots.some((b) => !b.name.trim() || !b.role.trim())) return toast.error("לכל בוט צריך שם ותפקיד");
    setBusy(true);
    try { const r = await createBotGroup({ name: name.trim(), context: context.trim(), bots }); toast.success("הקבוצה הוקמה"); onDone(r.id); }
    catch (e) { toast.error(e instanceof Error ? e.message : "ההקמה נכשלה"); }
    finally { setBusy(false); }
  };

  return (
    <>
      <PageHeader title="הקמה" />
      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl space-y-4 p-4 md:p-6">
          <button onClick={onCancel} className="inline-flex items-center gap-1 text-sm text-muted-foreground"><ArrowRight className="size-4" /> חזרה</button>
          <div className="grid grid-cols-2 gap-2">
            {([["team", "חברה", Building2], ["solo", "בוט בודד", User]] as const).map(([k, t, Icon]) => (
              <button key={k} onClick={() => pick(k)} className={cn("flex min-h-11 items-center justify-center gap-2 rounded-lg border px-3 font-medium", kind === k ? "border-primary bg-primary/10" : "border-border")}>
                <Icon className="size-4" /> {t}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm text-muted-foreground">תבנית מוכנה:</span>
            {PRESETS.map((p) => (
              <button key={p.key} onClick={() => usePreset(p)} className="min-h-9 rounded-full border border-border px-3 text-sm hover:bg-accent">{p.label}</button>
            ))}
          </div>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="שם (למשל Droppy)" aria-label="שם הקבוצה" className={cn(field, "w-full")} />
          <textarea value={context} onChange={(e) => setContext(e.target.value)} rows={4} aria-label="הקשר משותף"
            placeholder="מה החברה עושה? קהל יעד, מוצר, טון דיבור, מטרות. כל הבוטים יכירו את זה תמיד."
            className={area} />
          <div className="space-y-3">
            {bots.map((b, i) => {
              const bad = descendants(bots, i);
              return (
                <div key={i} className="rounded-xl border border-border bg-card p-3">
                  <div className="flex items-center gap-2">
                    <input value={b.name} onChange={(e) => upd(i, { name: e.target.value })} aria-label="שם הבוט" className={cn(field, "min-w-0 flex-1")} />
                    {reports(i) > 0 && <span className="shrink-0 rounded-full bg-primary/10 px-2 py-1 text-xs">מנהל · {reports(i)}</span>}
                    <label className="flex shrink-0 items-center gap-1 text-sm" title="גלישה ברשת ובדפדפן בענן"><input type="checkbox" checked={!!b.web} onChange={(e) => upd(i, { web: e.target.checked })} /> <Globe className="size-4" /></label>
                    {bots.length > 1 && (
                      <button onClick={() => remove(i)} aria-label="הסר בוט" className="grid size-11 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-accent"><Trash2 className="size-4" /></button>
                    )}
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <label className="text-xs text-muted-foreground">מדווח ל
                      <select value={b.boss ?? -1} onChange={(e) => upd(i, { boss: Number(e.target.value) })} className={cn(field, "mt-1 w-full text-sm")}>
                        <option value={-1}>אני (בלי מנהל)</option>
                        {bots.map((o, j) => (j === i || bad.has(j) ? null : <option key={j} value={j}>{o.name}</option>))}
                      </select>
                    </label>
                    <label className="text-xs text-muted-foreground">מחלקה
                      <div className="mt-1"><DeptInput value={b.dept ?? ""} onChange={(v) => upd(i, { dept: v })} list={depts} /></div>
                    </label>
                  </div>
                  <textarea value={b.role} onChange={(e) => upd(i, { role: e.target.value })} rows={3} aria-label="תפקיד" className={cn(area, "mt-2 text-sm")} />
                </div>
              );
            })}
            {bots.length < 12 && (
              <div className="flex flex-wrap gap-2">
                <button onClick={() => add(false)} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-dashed border-border px-4 text-sm"><Plus className="size-4" /> הוסף עובד</button>
                <button onClick={() => add(true)} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-dashed border-border px-4 text-sm"><Plus className="size-4" /> הוסף מנהל</button>
              </div>
            )}
          </div>
          <button onClick={submit} disabled={busy} className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-primary font-medium text-primary-foreground disabled:opacity-50">
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Building2 className="size-4" />} הקם
          </button>
        </div>
      </div>
    </>
  );
}

// ---------- open group ----------
function sortedBots(g: BotGroup): GroupBot[] {
  // managers (with reports or no boss) first, then workers, grouped by dept
  const isMgr = (b: GroupBot) => !b.boss || g.bots.some((x) => x.boss === b.id);
  return [...g.bots].sort((a, b) => Number(isMgr(b)) - Number(isMgr(a)) || (a.dept || "").localeCompare(b.dept || "", "he"));
}

function GroupView({ id, onBack }: { id: string; onBack: () => void }) {
  const [g, setG] = useState<BotGroup | null>(null);
  const [target, setTarget] = useState<string>("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<"chat" | "org">("chat");
  const [pending, setPending] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const reload = async () => { try { setG(await getBotGroup(id)); } catch (e) { toast.error(e instanceof Error ? e.message : "הטעינה נכשלה"); } };
  useEffect(() => { void reload(); }, [id]);

  const bot = g ? g.bots.find((b) => b.id === target) ?? g.bots.find((b) => !b.boss) ?? g.bots[0] : undefined;
  const msgs = bot?.history ?? [];
  useEffect(() => { endRef.current?.scrollIntoView({ block: "end" }); }, [msgs.length, pending, bot?.id]);

  const send = async () => {
    const t = text.trim();
    if (!t || busy || !g || !bot) return;
    setBusy(true); setPending(t); setText("");
    try { await chatBotGroup(g.id, t, bot.id); await reload(); }
    catch (e) { toast.error(e instanceof Error ? e.message : "השליחה נכשלה"); setText(t); }
    finally { setBusy(false); setPending(null); }
  };
  const clear = async () => {
    if (!g || !bot || !window.confirm(`למחוק את היסטוריית השיחה עם ${bot.name}? הזיכרון הקבוע נשאר.`)) return;
    try { await clearBotGroup(g.id, bot.id); await reload(); } catch (e) { toast.error(e instanceof Error ? e.message : "המחיקה נכשלה"); }
  };
  const removeGroup = async () => {
    if (!g || !window.confirm(`למחוק את "${g.name}" עם כל הבוטים והזיכרון שלהם?`)) return;
    try { await deleteBotGroup(g.id); onBack(); } catch (e) { toast.error(e instanceof Error ? e.message : "המחיקה נכשלה"); }
  };

  if (!g || !bot) return (<><PageHeader title="חברות בוטים" /><div className="grid flex-1 place-items-center"><Loader2 className="size-6 animate-spin" /></div></>);
  const reportsCount = g.bots.filter((x) => x.boss === bot.id).length;

  return (
    <>
      <PageHeader title={g.name} />
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="mx-auto flex w-full max-w-3xl items-center justify-between gap-2 px-4 pt-3">
          <button onClick={onBack} className="inline-flex items-center gap-1 text-sm text-muted-foreground"><ArrowRight className="size-4" /> כל הקבוצות</button>
          <span className="text-sm text-muted-foreground">עלות כוללת {usd(g.cost)}</span>
        </div>
        <div className="mx-auto mt-2 grid w-full max-w-3xl grid-cols-2 gap-2 px-4">
          {([["chat", "שיחה"], ["org", "מבנה ובוטים"]] as const).map(([k, t]) => (
            <button key={k} onClick={() => setTab(k)} className={cn("min-h-11 rounded-lg border font-medium", tab === k ? "border-primary bg-primary/10" : "border-border")}>{t}</button>
          ))}
        </div>

        {tab === "chat" ? (
          <>
            <div className="mx-auto mt-2 w-full max-w-3xl px-4">
              <label className="text-xs text-muted-foreground">מדבר עם</label>
              <select value={bot.id} onChange={(e) => setTarget(e.target.value)} className={cn(field, "mt-1 w-full")}>
                {sortedBots(g).map((b) => (
                  <option key={b.id} value={b.id}>{b.name}{b.dept ? ` · ${b.dept}` : ""}{g.bots.some((x) => x.boss === b.id) ? " (מנהל)" : ""}</option>
                ))}
              </select>
              <p className="mt-1 text-xs text-muted-foreground">
                {reportsCount > 0 ? `מנהל של ${g.bots.filter((x) => x.boss === bot.id).map((x) => x.name).join(", ")}. נותנים לו משימה והוא מפרק אותה.` : "עובד. עונה בעצמו."}
              </p>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              <div className="mx-auto max-w-3xl space-y-3 p-4">
                {msgs.length === 0 && !pending && <p className="text-center text-sm text-muted-foreground">כתוב ל{bot.name} את המשימה.</p>}
                {msgs.map((m, i) => (
                  <div key={i} className={cn("max-w-[90%] whitespace-pre-wrap rounded-2xl px-4 py-2", m.role === "user" ? "ms-auto bg-primary text-primary-foreground" : "bg-muted")}>
                    {m.steps && m.steps.length > 0 && (
                      <div className="mb-2 space-y-1 border-b border-border pb-2 text-xs text-muted-foreground">
                        {m.steps.map((s, j) => <div key={j}>{s.from ? `${s.from} ← ` : ""}{s.bot}: {s.task}</div>)}
                      </div>
                    )}
                    {m.content}
                  </div>
                ))}
                {pending && <div className="ms-auto max-w-[90%] whitespace-pre-wrap rounded-2xl bg-primary px-4 py-2 text-primary-foreground">{pending}</div>}
                {busy && <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> {reportsCount > 0 ? "הצוות עובד…" : `${bot.name} עונה…`}</div>}
                <div ref={endRef} />
              </div>
            </div>
            <div className="border-t border-border p-3">
              <div className="mx-auto flex max-w-3xl items-end gap-2">
                <textarea value={text} onChange={(e) => setText(e.target.value)} rows={2} aria-label="הודעה" placeholder={`משימה ל${bot.name}`}
                  onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void send(); }}
                  className={cn(area, "min-w-0 flex-1")} />
                <button onClick={send} disabled={busy || !text.trim()} aria-label="שלח" className="grid size-11 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground disabled:opacity-50"><Send className="size-4" /></button>
              </div>
              <div className="mx-auto mt-1 max-w-3xl text-end"><button onClick={clear} className="text-xs text-muted-foreground underline">נקה היסטוריה</button></div>
            </div>
          </>
        ) : (
          <OrgTab g={g} reload={reload} onDelete={removeGroup} />
        )}
      </div>
    </>
  );
}

function TreeNode({ g, b, lvl }: { g: BotGroup; b: GroupBot; lvl: number }) {
  const kids = g.bots.filter((x) => x.boss === b.id);
  return (
    <>
      <div className="flex items-center gap-2 py-1" style={{ marginInlineStart: lvl * 18 }}>
        {kids.length > 0 ? <Users className="size-4 text-muted-foreground" /> : <User className="size-4 text-muted-foreground" />}
        <span className={kids.length ? "font-medium" : ""}>{b.name}</span>
        {b.dept && <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">{b.dept}</span>}
        {b.web && <Globe className="size-3.5 text-muted-foreground" />}
      </div>
      {kids.map((k) => <TreeNode key={k.id} g={g} b={k} lvl={lvl + 1} />)}
    </>
  );
}

function OrgTab({ g, reload, onDelete }: { g: BotGroup; reload: () => Promise<void>; onDelete: () => void }) {
  const [name, setName] = useState(g.name);
  const [context, setContext] = useState(g.context);
  const tops = g.bots.filter((b) => !b.boss);
  const mgrs = g.bots.filter((b) => g.bots.some((x) => x.boss === b.id)).length;
  const depts = [...new Set(g.bots.map((b) => b.dept).filter(Boolean))];
  const saveGroup = async () => {
    try { await patchBotGroup(g.id, { name, context }); toast.success("נשמר"); await reload(); } catch (e) { toast.error(e instanceof Error ? e.message : "השמירה נכשלה"); }
  };
  const add = async (manager: boolean) => {
    try { await addGroupBot(g.id, { name: manager ? "מנהל חדש" : "עובד חדש", role: "תאר כאן את התפקיד", boss: manager ? "" : tops[0]?.id }); await reload(); } catch (e) { toast.error(e instanceof Error ? e.message : "ההוספה נכשלה"); }
  };
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto max-w-3xl space-y-4 p-4">
        <section className="rounded-xl border border-border bg-card p-3">
          <div className="mb-2 flex items-center gap-2 rounded-lg bg-primary/10 px-2 py-1 text-sm"><User className="size-4" /> אתה</div>
          {tops.map((b) => <TreeNode key={b.id} g={g} b={b} lvl={1} />)}
          <p className="mt-2 text-xs text-muted-foreground">{g.bots.length} בוטים · {mgrs} מנהלים · {g.bots.length - mgrs} עובדים · {depts.length} מחלקות · {tops.length} מדווחים אליך ישירות</p>
        </section>
        <section className="space-y-2 rounded-xl border border-border bg-card p-3">
          <input value={name} onChange={(e) => setName(e.target.value)} aria-label="שם הקבוצה" className={cn(field, "w-full")} />
          <textarea value={context} onChange={(e) => setContext(e.target.value)} rows={4} aria-label="הקשר משותף" placeholder="הקשר משותף לכל הבוטים" className={area} />
          <button onClick={saveGroup} className="min-h-11 rounded-lg bg-primary px-4 font-medium text-primary-foreground">שמור</button>
        </section>
        {g.bots.map((b) => <BotCard key={b.id} g={g} b={b} depts={depts} reload={reload} />)}
        {g.bots.length < 12 && (
          <div className="flex flex-wrap gap-2">
            <button onClick={() => add(false)} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-dashed border-border px-4 text-sm"><Plus className="size-4" /> הוסף עובד</button>
            <button onClick={() => add(true)} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-dashed border-border px-4 text-sm"><Plus className="size-4" /> הוסף מנהל</button>
          </div>
        )}
        <div><button onClick={onDelete} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-destructive px-4 text-sm text-destructive"><Trash2 className="size-4" /> מחק את הקבוצה</button></div>
      </div>
    </div>
  );
}

function BotCard({ g, b, depts, reload }: { g: BotGroup; b: GroupBot; depts: string[]; reload: () => Promise<void> }) {
  const [name, setName] = useState(b.name);
  const [role, setRole] = useState(b.role);
  const [web, setWeb] = useState(b.web);
  const [dept, setDept] = useState(b.dept);
  const [boss, setBoss] = useState(b.boss);
  const [memory, setMemory] = useState(b.memory);
  useEffect(() => { setMemory(b.memory); setBoss(b.boss); setName(b.name); setDept(b.dept); }, [b.memory, b.boss, b.name, b.dept]);

  // a bot can't report to itself or to anyone below it
  const below = new Set<string>();
  const walk = (id: string) => g.bots.forEach((x) => { if (x.boss === id && !below.has(x.id)) { below.add(x.id); walk(x.id); } });
  walk(b.id);
  const reports = g.bots.filter((x) => x.boss === b.id).length;

  const save = async () => {
    try { await patchGroupBot(g.id, b.id, { name, role, web, dept, boss, memory }); toast.success("נשמר"); await reload(); } catch (e) { toast.error(e instanceof Error ? e.message : "השמירה נכשלה"); }
  };
  const remove = async () => {
    if (!window.confirm(`להסיר את ${b.name}?${reports ? " הכפופים שלו יעברו למנהל שמעליו." : ""}`)) return;
    try { await deleteGroupBot(g.id, b.id); await reload(); } catch (e) { toast.error(e instanceof Error ? e.message : "ההסרה נכשלה"); }
  };
  return (
    <section className="space-y-2 rounded-xl border border-border bg-card p-3">
      <div className="flex items-center gap-2">
        <input value={name} onChange={(e) => setName(e.target.value)} aria-label="שם הבוט" className={cn(field, "min-w-0 flex-1")} />
        {reports > 0 && <span className="shrink-0 rounded-full bg-primary/10 px-2 py-1 text-xs">מנהל · {reports}</span>}
        <label className="flex shrink-0 items-center gap-1 text-sm" title="גלישה ברשת ובדפדפן בענן"><input type="checkbox" checked={web} onChange={(e) => setWeb(e.target.checked)} /> <Globe className="size-4" /></label>
        <span className="shrink-0 text-xs text-muted-foreground">{usd(b.cost)}</span>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <label className="text-xs text-muted-foreground">מדווח ל
          <select value={boss} onChange={(e) => setBoss(e.target.value)} className={cn(field, "mt-1 w-full text-sm")}>
            <option value="">אני (בלי מנהל)</option>
            {g.bots.map((o) => (o.id === b.id || below.has(o.id) ? null : <option key={o.id} value={o.id}>{o.name}</option>))}
          </select>
        </label>
        <label className="text-xs text-muted-foreground">מחלקה
          <div className="mt-1"><DeptInput value={dept} onChange={setDept} list={depts} /></div>
        </label>
      </div>
      <textarea value={role} onChange={(e) => setRole(e.target.value)} rows={3} aria-label="תפקיד" className={cn(area, "text-sm")} />
      <label className="block text-xs text-muted-foreground">זיכרון קבוע (הבוט מעדכן לבד, אפשר לערוך)</label>
      <textarea value={memory} onChange={(e) => setMemory(e.target.value)} rows={4} aria-label="זיכרון" className={cn(area, "text-sm")} />
      <div className="flex gap-2">
        <button onClick={save} className="min-h-11 rounded-lg bg-primary px-4 font-medium text-primary-foreground">שמור</button>
        {g.bots.length > 1 && <button onClick={remove} className="min-h-11 rounded-lg border border-border px-4 text-sm">הסר</button>}
      </div>
    </section>
  );
}
