import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { PageHeader } from "@/components/app/PageHeader";
import { ModelSelector } from "@/components/app/ChatView";
import { useTheme } from "@/components/app/ThemeToggle";
import { StatusDot } from "@/components/app/StatusDot";
import { Btn, Card, Row, Toggle } from "@/components/app/ui";
import { useCredits, fmtUsd, creditsColor } from "@/components/app/CreditsBadge";
import { disablePush, enablePush, getAgents, getSettings, isPushEnabled, pushSupported, sendTestPush, type SettingsData } from "@/lib/api";
import { deleteAllLocalChats, setStoredModel, useLocalChats } from "@/lib/chatStore";
import { getLastSync, syncNow } from "@/lib/chatSync";
import { cleanName, deletePrompt, restoreDefaultPrompts, savePrompt, usePrompts } from "@/lib/promptStore";
import { useApi } from "@/lib/useApi";
import { useEffect } from "react";

export const Route = createFileRoute("/settings")({
  head: () => ({
    meta: [
      { title: "הגדרות · Michael AI" },
      { name: "description", content: "מודל ברירת מחדל, ערכת נושא ומצב חיבורים" },
      { property: "og:title", content: "הגדרות · Michael AI" },
      { property: "og:description", content: "הגדרות Michael AI" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: SettingsPage,
});

const sessionTxt = { LOGGED_IN: "מחובר", LOGIN_REQUIRED: "נדרשת התחברות", CHECKPOINT: "נדרש אימות", UNKNOWN: "לא ידוע" };

function CreditsCard() {
  const { data, error, loading, refresh } = useCredits();
  const usd = (v: number | null | undefined) => <bdi dir="ltr">{fmtUsd(v)}</bdi>;
  return (
    <Card title="OpenRouter">
      {error || !data ? (
        <Row meta={loading ? "טוען…" : "לא זמין"}>יתרה</Row>
      ) : (
        <>
          <Row meta={<span className={`font-medium ${creditsColor(data.remaining)}`}>{usd(data.remaining)}</span>}>נותרו</Row>
          <Row meta={usd(data.totalCredits)}>סך הכול נטען</Row>
          <Row meta={usd(data.totalUsage)}>נוצל</Row>
          <Row meta={usd(data.keyUsage)}>נוצל במפתח של האתר</Row>
          {data.keyLimit !== null && (
            <Row meta={<>{usd(data.keyLimitRemaining)} מתוך {usd(data.keyLimit)}</>}>מגבלת המפתח</Row>
          )}
        </>
      )}
      <Btn className="mt-3" onClick={() => { void refresh(); }}>{loading ? "מרענן…" : "רענן"}</Btn>
    </Card>
  );
}

function PushCard() {
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { void isPushEnabled().then(setOn).catch(() => setOn(false)); }, []);
  const toggle = async () => {
    setBusy(true);
    try {
      if (on) { await disablePush(); setOn(false); toast("ההתראות כובו במכשיר הזה"); }
      else { await enablePush(); setOn(true); toast.success("ההתראות הופעלו במכשיר הזה 🔔"); }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "הפעלת ההתראות נכשלה");
    } finally { setBusy(false); }
  };
  const test = async () => {
    try { await sendTestPush(); toast("נשלחה התראת בדיקה — אפשר לסגור את האפליקציה ולחכות לה"); }
    catch (e) { toast.error(e instanceof Error ? e.message : "שליחת הבדיקה נכשלה"); }
  };
  return (
    <Card title="🔔 התראות">
      {!pushSupported() ? (
        <Row meta="לא נתמך">התראות בדפדפן הזה</Row>
      ) : (
        <>
          <Row meta={<Toggle label="התראות" checked={on} onChange={() => { if (!busy) void toggle(); }} />}>התראות במכשיר הזה</Row>
          <p className="mt-1 text-xs text-muted-foreground">מגיעות גם כשהאפליקציה סגורה — למשל כשסרטון מוכן. צריך להפעיל בכל מכשיר בנפרד.</p>
          {on && <Btn className="mt-3" onClick={() => { void test(); }}>שלח התראת בדיקה</Btn>}
        </>
      )}
    </Card>
  );
}

function ChatsCard() {
  const chats = useLocalChats();
  const [syncing, setSyncing] = useState(false);
  const [lastSync, setLastSync] = useState(0);
  useEffect(() => { setLastSync(getLastSync()); }, []);
  const sync = async () => {
    setSyncing(true);
    try {
      const r = await syncNow();
      setLastSync(getLastSync());
      toast.success(r.pulled || r.pushed ? `סונכרן: ${r.pulled} התקבלו, ${r.pushed} נשלחו` : "הכול מסונכרן");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "הסנכרון נכשל");
    } finally { setSyncing(false); }
  };
  const lockedCount = chats.filter((c) => c.locked).length;
  const deletable = chats.length - lockedCount;
  const deleteAll = () => {
    if (deletable === 0) { toast("אין שיחות למחיקה. כל השיחות נעולות"); return; }
    const typed = window.prompt(`פעולה זו תמחק לצמיתות ${deletable} שיחות מהדפדפן${lockedCount ? ` (${lockedCount} שיחות נעולות יישארו)` : ""}.\nכדי לאשר, הקלד: מחק הכל`);
    if (typed === null) return;
    if (typed.trim() === "מחק הכל") {
      const n = deleteAllLocalChats();
      toast.success(`${n} שיחות נמחקו${lockedCount ? `, ${lockedCount} נעולות נשארו` : ""}`);
    } else {
      toast.error("הטקסט לא תאם, שום דבר לא נמחק");
    }
  };
  return (
    <Card title="שיחות">
      <Row meta={`${chats.length}`}>שיחות שמורות בדפדפן</Row>
      <Row meta={`${lockedCount}`}>שיחות נעולות</Row>
      <Row meta={lastSync ? new Date(lastSync).toLocaleString("he-IL", { dateStyle: "short", timeStyle: "short" }) : "עדיין לא"}>סנכרון אחרון בין מכשירים</Row>
      <Btn className="mt-3" onClick={() => { void sync(); }}>{syncing ? "מסנכרן…" : "סנכרן עכשיו"}</Btn>
      <Btn className="mt-3 text-destructive" onClick={deleteAll}>מחק את כל השיחות</Btn>
    </Card>
  );
}

function PromptsCard() {
  const prompts = usePrompts();
  const [form, setForm] = useState<{ id?: string; name: string; text: string } | null>(null);
  const save = () => {
    if (!form) return;
    if (!cleanName(form.name)) { toast.error("חסר שם לתבנית"); return; }
    if (!form.text.trim()) { toast.error("חסר טקסט לתבנית"); return; }
    savePrompt(form);
    setForm(null);
    toast.success("התבנית נשמרה");
  };
  const remove = (id: string, name: string) => {
    if (!window.confirm(`למחוק את התבנית "/${name}"?`)) return;
    deletePrompt(id);
  };
  const field = "min-h-11 w-full rounded-lg border border-border bg-background px-3 text-base outline-none focus:ring-1 focus:ring-ring";
  return (
    <Card title="תבניות פרומפט">
      <p className="mb-2 text-xs text-muted-foreground">בצ'אט, הקלד / ובחר תבנית. היא תיכנס לתיבת ההודעה ואפשר להמשיך לכתוב אחריה.</p>
      {prompts.length === 0 && <p className="py-2 text-sm text-muted-foreground">אין תבניות עדיין</p>}
      <ul className="divide-y divide-border">
        {prompts.map((p) => (
          <li key={p.id} className="flex items-center gap-2 py-1">
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium">/{p.name}</div>
              <div className="truncate text-xs text-muted-foreground">{p.text.trim()}</div>
            </div>
            <Btn onClick={() => setForm({ id: p.id, name: p.name, text: p.text })}>ערוך</Btn>
            <Btn className="text-destructive" onClick={() => remove(p.id, p.name)}>מחק</Btn>
          </li>
        ))}
      </ul>
      {form ? (
        <div className="mt-3 space-y-2 rounded-lg border border-border p-3">
          <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="שם הפקודה (למשל: סכם)" aria-label="שם הפקודה" className={field} />
          <textarea value={form.text} onChange={(e) => setForm({ ...form, text: e.target.value })} rows={5} placeholder="הטקסט שייכנס לתיבת ההודעה" aria-label="טקסט התבנית"
            className="w-full rounded-lg border border-border bg-background px-3 py-2 text-base outline-none focus:ring-1 focus:ring-ring" />
          <div className="flex gap-2"><Btn onClick={save}>שמור</Btn><Btn onClick={() => setForm(null)}>ביטול</Btn></div>
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2">
          <Btn onClick={() => setForm({ name: "", text: "" })}>תבנית חדשה</Btn>
          <Btn onClick={() => { const n = restoreDefaultPrompts(); toast(n ? `${n} תבניות שוחזרו` : "כל תבניות ברירת המחדל קיימות"); }}>שחזר תבניות ברירת מחדל</Btn>
        </div>
      )}
    </Card>
  );
}

function SettingsPage() {
  const { dark, set } = useTheme();
  const agents = useApi(getAgents, [], []);
  const settings = useApi<SettingsData | null>(getSettings, [], null);
  const [model, setModelState] = useState("");
  useEffect(() => { if (settings) setModelState(settings.defaultModel); }, [settings]);
  // legacy has no settings save endpoint; model choice is kept like selectModel() does
  const setModel = (m: string) => { setModelState(m); setStoredModel(m); };
  return (
    <>
      <PageHeader title="הגדרות" />
      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl space-y-4 p-4 md:p-8">
          <Card title="כללי">
            <Row meta={<ModelSelector value={model} onChange={setModel} />}>מודל ברירת מחדל</Row>
            <Row meta={<Toggle label="מצב כהה" checked={dark} onChange={set} />}>מצב כהה</Row>
          </Card>
          <CreditsCard />
          <PushCard />
          <PromptsCard />
          <ChatsCard />
          <Card title="סוכנים">
            {agents.map((a) => <Row key={a.id} meta={<span className="flex items-center gap-2"><StatusDot status={a.status} />{a.status === "online" ? "מחובר" : "מנותק"}</span>}>{a.name}</Row>)}
          </Card>
          <Card title="פייסבוק ודפדפן">
            <Row meta={settings?.browserHealth ? <span className="flex items-center gap-2"><StatusDot status={settings.browserHealth.ok ? "online" : "offline"} /><span dir="ltr" className="max-sm:hidden">{settings.browserHealth.version}</span></span> : "לא זמין"}>דפדפן Chrome</Row>
            <Row meta={settings?.facebookSession ? sessionTxt[settings.facebookSession] : "לא זמין"}>חיבור לפייסבוק</Row>
            <Btn className="mt-3" onClick={() => toast("בדיקת חיבור התחילה (דמו)")}>בדוק חיבור</Btn>
          </Card>
        </div>
      </div>
    </>
  );
}
