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
import { useApi } from "@/lib/useApi";
import { useEffect } from "react";

export const Route = createFileRoute("/settings")({
  head: () => ({
    meta: [
      { title: "הגדרות · Michael AI" },
      { name: "description", content: "מודל ברירת מחדל, ערכת נושא ומצב חיבורים" },
      { property: "og:title", content: "הגדרות · Michael AI" },
      { property: "og:description", content: "הגדרות Michael AI" },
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
