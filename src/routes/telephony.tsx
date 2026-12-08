import { createFileRoute, useHydrated } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Phone, PhoneCall, PhoneOff, Star, Ban, Trash2, Plus, ShieldCheck, Power } from "lucide-react";
import { PageHeader } from "@/components/app/PageHeader";
import { HermesVoiceTalk } from "@/components/app/HermesVoiceTalk";
import { Btn } from "@/components/app/ui";
import { getTelOverview, telDecide, telDelete, telMessageEdit, telPendingAction, telDialConfirm, telDialRequest, telDialResolve, telSetOutSwitch, telSaveConfig, telSetSwitch, ApiError, isMockMode, type TelCall, type TelContact, type TelContactKind, type TelOverview, type TelHealth } from "@/lib/api";
import { cn } from "@/lib/utils";
import { CallHistory } from "@/components/telephony/CallHistory";
import { QuickWhispers } from "@/components/telephony/QuickWhispers";
import { CallSimulator } from "@/components/telephony/CallSimulator";
import { DEFAULT_QUICK_WHISPERS } from "@/lib/telephonyWhispers";
import { MessageList } from "@/components/telephony/MessageList";
import { VoiceDiagLogs } from "@/components/telephony/VoiceDiagLogs";

export const Route = createFileRoute("/telephony")({
  head: () => ({ meta: [{ title: "טלפוניה · Michael AI" }, { name: "description", content: "מאיה עונה לטלפון: שיחות, הודעות ואנשי קשר" }, { property: "og:title", content: "טלפוניה · Michael AI" }, { property: "og:description", content: "ניהול שיחות מאיה והכנת הנחיות מותאמות אישית" }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: TelephonyPage,
});

const STATE: Record<string, string> = {
  screening: "מאיה מבררת", awaiting_owner: "ממתין להחלטה שלך", transferring: "מעביר אליך", transferred: "הועבר אליך",
  taking_message: "מאיה לוקחת הודעה", message_taken: "הודעה נרשמה", ended: "הסתיים", rejected: "נחסם", outbound: "שיחה יוצאת",
};
const KIND: Record<string, string> = { vip: "VIP", allowed: "מורשה", blocked: "חסום", unknown: "לא מוכר", outbound: "יוצאת" };
const BLOCKED: Record<string, string> = {
  provider_cannot_transfer: "הספק לא תומך בהעברה מהשרת", provider_error: "הספק נכשל בהעברה", no_owner_number: "לא הוגדר המספר שלך",
  loop_caller_is_owner_or_maya: "מניעת לולאה: המתקשר הוא אתה או מאיה", loop_forwarded_from_owner: "מניעת לולאה: השיחה הופנתה מהקו שלך",
  loop_recent_transfer: "מניעת לולאה: הועברה שיחה אליך ממש עכשיו", already_transferred: "כבר הועברה פעם אחת", loop_owner_is_maya: "המספר שלך זהה למספר של מאיה",
};
const fmtTime = (t: number) => new Date(t).toLocaleString("he-IL", { dateStyle: "short", timeStyle: "short" });
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
const errMsg = (e: unknown, f: string) => (e instanceof ApiError ? e.message : f);
type Tab = "calls" | "messages" | "history" | "contacts" | "settings" | "dial";

export function TelephonyPage() {
  const hydrated = useHydrated();
  const [data, setData] = useState<TelOverview | null>(null);
  const [tab, setTab] = useState<Tab>("calls");
  const [whispers, setWhispers] = useState(() => [...DEFAULT_QUICK_WHISPERS]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try { setData(await getTelOverview()); setError(null); } catch (e) { setError(errMsg(e, "טעינת הטלפוניה נכשלה")); }
  }, []);
  useEffect(() => { void load(); const t = setInterval(() => { void load(); }, 5000); return () => clearInterval(t); }, [load]);

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    if (busy) return; setBusy(true);
    try { await fn(); toast.success(ok); await load(); } catch (e) { toast.error(errMsg(e, "הפעולה נכשלה")); } finally { setBusy(false); }
  };
  const pending = (data?.calls ?? []).filter((c) => c.decision);
  // Turning ON needs a configured provider and both numbers. The server also refuses without numbers, and without its secrets
  // (tool token, webhook secret) every webhook is refused anyway; the screen does not offer what cannot work.
  const missing = data ? [
    // SIP (e.g. Telnyx -> ElevenLabs) needs no provider account on the server: it is "configured" once the phone agent id is set.
    ...(data.provider === "twilio" || data.provider === "mock" || (data.provider === "sip" && data.settings.phoneAgentId) ? [] : [data.provider === "sip" ? "מזהה סוכנת הטלפון" : "ספק טלפוניה (מספר, חשבון וסודות בשרת)"]),
    // Your own number is only the transfer target; without transfer (SIP) Maya answers her number alone.
    ...(data.settings.ownerNumber || !data.capabilities.serverTransfer ? [] : ["המספר שלך"]),
    ...(data.settings.mayaNumber ? [] : ["המספר של מאיה"]),
  ] : [];
  const canTransfer = !!data?.capabilities.serverTransfer;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader title="טלפוניה · מאיה" />
      <main className="mx-auto w-full max-w-3xl flex-1 space-y-4 overflow-y-auto p-3 md:p-5">
        {hydrated && isMockMode() && <p className="rounded-lg bg-muted p-3 text-sm">מצב הדגמה: נתונים לדוגמה בלבד, בלי חיבור לשרת.</p>}
        <HermesVoiceTalk variant="card" diagUpload={!!data?.voiceDiag?.enabled} />
        {error && <p role="alert" className="rounded-lg border border-destructive/40 p-3 text-sm text-destructive">{error}</p>}
        {data && (
          <>
            <section aria-label="מצב השירות" className="flex flex-wrap items-center gap-3 rounded-xl border border-border p-3">
              <Power className={cn("size-5", data.enabled ? "text-green-600" : "text-muted-foreground")} aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="font-medium">{data.enabled ? "שירות הטלפון (SIP) פעיל" : "שירות הטלפון (SIP) כבוי"}</p>
                <p className="text-xs text-muted-foreground">ספק: {data.provider} · העברת שיחה: {canTransfer ? "זמינה" : "לא זמינה עד בדיקה אמיתית (רק הודעות)"} · היום: {data.usage.callsToday}/{data.limits.callsPerDay} שיחות · החודש: ${data.usage.costMonthUsd.toFixed(2)} מתוך ${data.limits.monthlyBudgetUsd}</p>
              </div>
              <Btn variant={data.enabled ? "danger" : "primary"} disabled={busy || (!data.enabled && missing.length > 0)} onClick={() => void act(() => telSetSwitch(!data.enabled), data.enabled ? "השירות כובה" : "השירות הופעל")}>
                {data.enabled ? "כבה" : "הפעל"}
              </Btn>
              {!data.enabled && missing.length > 0 && <p className="w-full text-xs text-muted-foreground">אי אפשר להפעיל עדיין. חסר: {missing.join(", ")}.</p>}
            </section>

            {data.health && <HealthCard health={data.health} enabled={data.enabled} />}

            {pending.map((c) => <DecisionCard key={c.id} call={c} busy={busy} canTransfer={canTransfer} onAct={(a) => void act(() => telDecide(c.id, c.decision!.id, a), a === "approve" ? "האישור נשלח. אם ההעברה לא תצליח, מאיה תיקח הודעה." : a === "decline" ? "השיחה נדחתה" : "מאיה תיקח הודעה")} />)}

            <nav role="tablist" aria-label="אזורי טלפוניה" className="flex gap-1 overflow-x-auto">
              {([["calls", "שיחות"], ["messages", `הודעות (${data.messages.filter((m) => !m.read).length})`], ["history", "היסטוריה והקלטות"], ["contacts", "אנשי קשר"], ["dial", "חיוג"], ["settings", "הגדרות"]] as [Tab, string][]).map(([k, l]) => (
                <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={cn("min-h-11 shrink-0 rounded-lg px-3 text-sm", tab === k ? "bg-accent font-medium" : "hover:bg-accent/60")}>{l}</button>
              ))}
            </nav>

            {tab === "calls" && <CallSimulator whispers={whispers} />}
            {tab === "calls" && <QuickWhispers whispers={whispers} onChange={setWhispers} />}
            {tab === "calls" && <CallsList calls={data.calls} busy={busy} onDelete={(id) => void act(() => telDelete("call", id), "השיחה נמחקה")} onDeleteAll={() => { if (window.confirm("למחוק את כל ההיסטוריה וההודעות? אי אפשר לשחזר.")) void act(() => telDelete("all_history"), "ההיסטוריה נמחקה"); }} retentionDays={data.limits.retentionDays} />}
            {tab === "messages" && (data.pendingMessages?.length ?? 0) > 0 && (
              <section aria-label="הודעות שלא אומתו" className="space-y-2 rounded-xl border border-dashed border-border p-3">
                <p className="text-sm font-medium">הודעות דפדפן שלא אומתו ({data.pendingMessages!.length})</p>
                <p className="text-xs text-muted-foreground">אלו אינן הודעות מאושרות. השרת מנסה לאמת אותן מול ElevenLabs. מה שלא אומת תוך 24 שעות ממתין לשיקולך ויימחק אוטומטית לפי מדיניות השמירה.</p>
                <ul className="space-y-2">
                  {data.pendingMessages!.map((p) => (
                    <li key={p.id} className="rounded-lg bg-muted/40 p-2 text-sm">
                      <p className="font-medium">{p.name || "מתקשר"} <span className="text-xs text-muted-foreground" dir="ltr">{p.callback}</span> <span className="text-xs">{p.state === "unverified" ? "לא אומתה תוך 24 שעות" : "ממתינה לאימות"}</span></p>
                      <p>{p.subject}</p>{p.text && <p className="text-muted-foreground">{p.text}</p>}
                      <p className="text-xs text-muted-foreground">{fmtTime(p.at)} · ניסיונות: {p.tries}{p.state === "pending" && p.nextAt ? ` · ניסיון הבא: ${fmtTime(p.nextAt)}` : ""} · יימחק עד {fmtTime(p.deleteAt)}</p>
                      <div className="mt-1 flex gap-2">
                        <Btn variant="ghost" disabled={busy} onClick={() => { if (window.confirm("לקבל כהודעה? לא ניתן היה לאמת שהיא הגיעה משיחה אמיתית.")) void act(() => telPendingAction(p.id, "accept"), "ההודעה התקבלה"); }}>קבל כהודעה</Btn>
                        <Btn variant="ghost" aria-label="מחק הודעה שלא אומתה" disabled={busy} onClick={() => { if (window.confirm("למחוק את ההודעה? לא ניתן לשחזר.")) void act(() => telPendingAction(p.id, "discard"), "ההודעה נמחקה"); }}><Trash2 className="size-4" /></Btn>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {tab === "messages" && (
              <MessageList
                messages={data.messages}
                triage={!!data.triage?.enabled}
                busy={busy}
                onEdit={(id, change) => void act(() => telMessageEdit(id, change), "ההודעה עודכנה")}
                onDelete={(id) => { if (window.confirm("למחוק את ההודעה? לא ניתן לשחזר.")) void act(() => telDelete("message", id), "ההודעה נמחקה"); }}
              />
            )}
            {tab === "history" && <CallHistory enabled={!!data.history?.enabled} deleteEnabled={!!data.history?.deleteEnabled} />}
            {tab === "contacts" && <Contacts initial={data.contacts} busy={busy} onSave={(list) => void act(() => telSaveConfig({ contacts: list }), "אנשי הקשר נשמרו")} />}
            {tab === "dial" && <Dial calls={data.calls} enabled={data.enabled} canDial={!!data.capabilities.outbound || !!data.outbound?.configured} outbound={data.outbound} limit={data.limits.dialsPerDay} used={data.usage.dialsToday} onChanged={() => void load()} />}
            {tab === "settings" && (
              <>
                <Settings data={data} busy={busy} onSave={(s) => void act(() => telSaveConfig({ settings: s }), "ההגדרות נשמרו")} />
                {data.voiceDiag && <VoiceDiagLogs enabled={data.voiceDiag.enabled} onChanged={() => void load()} />}
              </>
            )}
          </>
        )}
      </main>
    </div>
  );
}

function DecisionCard({ call, busy, canTransfer, onAct }: { call: TelCall; busy: boolean; canTransfer: boolean; onAct: (a: "approve" | "decline" | "message") => void }) {
  const [left, setLeft] = useState(() => Math.max(0, Math.ceil(((call.decision?.expiresAt ?? 0) - Date.now()) / 1000)));
  useEffect(() => { const t = setInterval(() => setLeft(Math.max(0, Math.ceil(((call.decision?.expiresAt ?? 0) - Date.now()) / 1000))), 1000); return () => clearInterval(t); }, [call.decision?.expiresAt]);
  return (
    <section aria-label="שיחה ממתינה להחלטה" className="space-y-3 rounded-xl border-2 border-primary p-3">
      <p className="flex items-center gap-2 font-medium"><PhoneCall className="size-5" aria-hidden /> {call.name || "מתקשר"} {call.kind === "vip" && <Star className="size-4" aria-label="VIP" />} <span className="text-sm text-muted-foreground" dir="ltr">{call.from || "חסוי"}</span></p>
      <p className="text-sm">סיבה: {call.reason || "לא נמסרה"}</p>
      <p className="text-xs text-muted-foreground">{left > 0 ? `נותרו ${left} שניות להחלטה. בלי החלטה, מאיה תיקח הודעה.` : "פג הזמן. מאיה לוקחת הודעה."}</p>
      {!canTransfer && <p className="text-xs text-muted-foreground">העברת שיחה אליך עדיין לא זמינה. אפשר לבקש ממאיה לקחת הודעה.</p>}
      <div className="grid grid-cols-3 gap-2">
        <Btn variant="primary" disabled={busy || left === 0 || !canTransfer} title={canTransfer ? undefined : "העברת שיחה לא זמינה עד בדיקה אמיתית"} onClick={() => onAct("approve")}>{canTransfer ? "העבר אליי" : "העברה לא זמינה"}</Btn>
        <Btn disabled={busy || left === 0} onClick={() => onAct("message")}>שתשאיר הודעה</Btn>
        <Btn variant="danger" disabled={busy || left === 0} onClick={() => onAct("decline")}>דחה</Btn>
      </div>
    </section>
  );
}

function CallsList({ calls, busy, onDelete, onDeleteAll, retentionDays }: { calls: TelCall[]; busy: boolean; onDelete: (id: string) => void; onDeleteAll: () => void; retentionDays: number }) {
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">תמלולים וסיכומים נשמרים {retentionDays} יום ונמחקים אוטומטית. הקלטות שמע לא נשמרות.</p>
      {calls.length === 0 && <p className="text-sm text-muted-foreground">אין שיחות.</p>}
      <ul className="space-y-2">
        {calls.map((c) => {
          const done = ["ended", "rejected", "message_taken"].includes(c.state);
          return (
            <li key={c.id} className="rounded-xl border border-border p-3">
              <div className="flex items-start gap-2">
                {c.kind === "blocked" ? <Ban className="mt-1 size-4" aria-hidden /> : c.kind === "outbound" ? <Phone className="mt-1 size-4" aria-hidden /> : <PhoneCall className="mt-1 size-4" aria-hidden />}
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{c.name || (c.kind === "outbound" ? c.to : c.from) || "חסוי"} <span className="text-xs text-muted-foreground">· {KIND[c.kind] ?? c.kind}</span></p>
                  <p className="text-sm">{STATE[c.state] ?? c.state}{c.durationSec ? ` · ${mmss(c.durationSec)}` : ""}{c.costUsd ? ` · $${c.costUsd.toFixed(2)}` : ""}</p>
                  {c.reason && <p className="text-sm text-muted-foreground">סיבה: {c.reason}</p>}
                  {c.summary && <p className="text-sm">{c.summary}</p>}
                  {c.transferBlocked && <p className="text-xs text-destructive">לא הועבר: {BLOCKED[c.transferBlocked] ?? c.transferBlocked}</p>}
                  <p className="text-xs text-muted-foreground">{fmtTime(c.startedAt)}</p>
                </div>
                {done && <Btn variant="ghost" aria-label="מחק שיחה" disabled={busy} onClick={() => onDelete(c.id)}><Trash2 className="size-4" /></Btn>}
              </div>
            </li>
          );
        })}
      </ul>
      {calls.length > 0 && <Btn variant="danger" disabled={busy} onClick={onDeleteAll}><Trash2 className="size-4" /> מחק את כל ההיסטוריה</Btn>}
    </div>
  );
}

function Contacts({ initial, busy, onSave }: { initial: TelContact[]; busy: boolean; onSave: (l: TelContact[]) => void }) {
  const [list, setList] = useState<TelContact[]>(initial);
  const [n, setN] = useState({ name: "", number: "", kind: "vip" as TelContactKind });
  useEffect(() => setList(initial), [initial]);
  const dirty = JSON.stringify(list) !== JSON.stringify(initial);
  return (
    <div className="space-y-3">
      <ul className="space-y-2">
        {list.length === 0 && <li className="text-sm text-muted-foreground">אין אנשי קשר.</li>}
        {list.map((c, i) => (
          <li key={c.number} className="flex items-center gap-2 rounded-xl border border-border p-2">
            <span className="min-w-0 flex-1 truncate">{c.name || "ללא שם"} <span className="text-xs text-muted-foreground" dir="ltr">{c.number}</span></span>
            <select aria-label={`סוג עבור ${c.name || c.number}`} value={c.kind} onChange={(e) => setList((p) => p.map((x, j) => (j === i ? { ...x, kind: e.target.value as TelContactKind } : x)))} className="min-h-11 rounded-lg border border-border bg-background px-2 text-sm">
              <option value="vip">VIP</option><option value="allowed">מורשה</option><option value="blocked">חסום</option>
            </select>
            <Btn variant="ghost" aria-label={`הסר ${c.name || c.number}`} onClick={() => setList((p) => p.filter((_, j) => j !== i))}><Trash2 className="size-4" /></Btn>
          </li>
        ))}
      </ul>
      <div className="grid gap-2 rounded-xl border border-dashed border-border p-2 sm:grid-cols-[1fr_1fr_auto_auto]">
        <input aria-label="שם" placeholder="שם" value={n.name} onChange={(e) => setN({ ...n, name: e.target.value })} className="min-h-11 rounded-lg border border-border bg-background px-3" />
        <input aria-label="מספר" placeholder="050-0000000" dir="ltr" inputMode="tel" value={n.number} onChange={(e) => setN({ ...n, number: e.target.value })} className="min-h-11 rounded-lg border border-border bg-background px-3" />
        <select aria-label="סוג" value={n.kind} onChange={(e) => setN({ ...n, kind: e.target.value as TelContactKind })} className="min-h-11 rounded-lg border border-border bg-background px-2">
          <option value="vip">VIP</option><option value="allowed">מורשה</option><option value="blocked">חסום</option>
        </select>
        <Btn disabled={!n.number.trim()} onClick={() => { setList((p) => [...p, { ...n, number: n.number.trim() }]); setN({ name: "", number: "", kind: "vip" }); }}><Plus className="size-4" /> הוסף</Btn>
      </div>
      <Btn variant="primary" disabled={busy || !dirty} onClick={() => onSave(list)}>שמור אנשי קשר</Btn>
      <p className="text-xs text-muted-foreground">השרת בודק כל מספר. מספר לא תקין לא יישמר.</p>
    </div>
  );
}

/** Outbound call status for the owner. Pending approval is shown by the approval box itself; a lost or unclear result is never retried automatically. */
function dialStatus(state?: string): { label: string; final: boolean; note?: string } {
  if (!state || state === "awaiting_owner" || state === "awaiting_confirm") return { label: "ממתין לאישור", final: false };
  if (state === "ended") return { label: "הסתיים", final: true };
  if (state === "unknown") return { label: "לא ברור אם השיחה יצאה", final: true, note: "בדוק בהיסטוריה. לא מחייגים שוב בלי אישור חדש." };
  if (["failed", "timeout", "overrun", "expired", "rejected"].includes(state)) return { label: "נכשל", final: true, note: "לא מחייגים שוב אוטומטית. כדי לנסות שוב צריך אישור חדש." };
  return { label: "מחייג", final: false };
}
function Dial({ calls, enabled, canDial, outbound, limit, used, onChanged }: { calls: TelCall[]; enabled: boolean; canDial: boolean; outbound?: TelOverview["outbound"]; limit: number; used: number; onChanged: () => void }) {
  const [cmd, setCmd] = useState(""); const [to, setTo] = useState(""); const [purpose, setPurpose] = useState("");
  const [options, setOptions] = useState<{ to: string; name: string }[]>([]);
  const [approval, setApproval] = useState<{ id: string; to: string; name: string; until: number } | null>(null);
  const [left, setLeft] = useState(0); const [busy, setBusy] = useState(false);
  const [placed, setPlaced] = useState<{ id: string; to: string; name: string } | null>(null);
  const placedCall = placed ? calls.find((c) => c.id === placed.id) : undefined;
  const st = dialStatus(placedCall?.state);
  // While a call is in progress the overview is refreshed; nothing here ever dials: a new call always needs a new approval.
  useEffect(() => { if (!placed || st.final) return; const t = setInterval(() => onChanged(), 4000); return () => clearInterval(t); }, [placed, st.final, onChanged]);
  useEffect(() => { if (!approval) return; const t = setInterval(() => { const l = Math.max(0, Math.ceil((approval.until - Date.now()) / 1000)); setLeft(l); if (l === 0) setApproval(null); }, 500); return () => clearInterval(t); }, [approval]);
  // Nothing is dialed here: this only asks the server for a single-use approval bound to this exact number.
  const request = async (number: string, name = "") => {
    setBusy(true); setOptions([]);
    try { const r = await telDialRequest(number, purpose); setApproval({ id: r.approval_id, to: r.to, name: r.name || name, until: Date.now() + r.expires_in * 1000 }); setLeft(r.expires_in); }
    catch (e) { toast.error(errMsg(e, "הבקשה נכשלה")); } finally { setBusy(false); }
  };
  const fromCommand = async () => {
    setBusy(true); setOptions([]);
    try {
      const r = await telDialResolve({ text: cmd });
      if (r.status === "ok" || r.status === "number") { setBusy(false); await request(r.to, r.name); return; }
      if (r.status === "ambiguous") setOptions(r.options);
      else if (r.status === "blocked") toast.error("איש הקשר חסום.");
      else if (r.status === "none") toast.error(`לא נמצא איש קשר בשם "${r.name ?? ""}". אפשר להקליד מספר.`);
      else toast.error("לא הבנתי למי להתקשר. נסה: מאיה, תתקשרי לדני.");
    } catch (e) { toast.error(errMsg(e, "הבקשה נכשלה")); } finally { setBusy(false); }
  };
  const confirm = async () => {
    if (!approval) return; setBusy(true);
    try { const r = await telDialConfirm(approval.id, approval.to); toast.success("מאיה מחייגת"); setPlaced({ id: r.call_id, to: approval.to, name: approval.name }); setApproval(null); setTo(""); setCmd(""); setPurpose(""); onChanged(); }
    catch (e) { toast.error(errMsg(e, "החיוג נכשל")); setApproval(null); onChanged(); } finally { setBusy(false); }
  };
  const switchOut = async (on: boolean) => {
    setBusy(true);
    try { await telSetOutSwitch(on); toast.success(on ? "החיוג היוצא הופעל" : "החיוג היוצא כובה"); onChanged(); }
    catch (e) { toast.error(errMsg(e, "שינוי המתג נכשל")); } finally { setBusy(false); }
  };
  if (!enabled) return <p className="text-sm text-muted-foreground">החיוג זמין רק כשהשירות פעיל.</p>;
  if (!canDial) return <p className="text-sm text-muted-foreground">ספק הטלפוניה הנוכחי לא תומך בחיוג יוצא.</p>;
  const outOff = !!outbound && !outbound.enabled;
  return (
    <div className="space-y-3">
      {placed && (
        <div role="status" aria-label="סטטוס חיוג" className="rounded-xl border border-border p-3 text-sm">
          <b>{st.label}</b> · {placed.name ? `${placed.name} · ` : ""}<span dir="ltr">{placed.to}</span>
          {st.note && <p className="text-xs text-muted-foreground">{st.note}</p>}
          {st.final && <Btn disabled={busy} onClick={() => setPlaced(null)}>סגור</Btn>}
        </div>
      )}
      {outbound && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-border p-3">
          <div className="text-sm"><b>חיוג יוצא: {outbound.enabled ? "פעיל" : "כבוי"}</b><p className="text-xs text-muted-foreground">מאיה מחייגת רק לבקשתך ורק אחרי אישור שלך כאן. החודש: ${outbound.monthSpentUsd.toFixed(2)} מתוך ${outbound.monthlyBudgetUsd}.</p></div>
          <Btn variant={outbound.enabled ? "danger" : "primary"} disabled={busy} onClick={() => void switchOut(!outbound.enabled)}>{outbound.enabled ? "כבה חיוג יוצא" : "הפעל חיוג יוצא"}</Btn>
        </div>
      )}
      {outOff ? <p className="text-sm text-muted-foreground">החיוג היוצא כבוי. הפעל אותו כדי לבקש חיוג.</p> : (<>
      <p className="text-xs text-muted-foreground">כל חיוג דורש שני שלבים: בקשה ואישור עבור אותו מספר, בתוך 2 דקות. היום: {used}/{limit} חיוגים.</p>
      {!approval ? (
        <div className="grid gap-2">
          <input aria-label="פקודת חיוג" placeholder="מאיה, תתקשרי לדני" value={cmd} onChange={(e) => setCmd(e.target.value)} className="min-h-11 rounded-lg border border-border bg-background px-3" />
          <Btn disabled={busy || !cmd.trim()} onClick={() => void fromCommand()}><PhoneCall className="size-4" /> מצא ובקש אישור</Btn>
          {options.length > 0 && (
            <div role="group" aria-label="בחר למי להתקשר" className="grid gap-2 rounded-xl border border-border p-2">
              <p className="text-xs text-muted-foreground">יש כמה התאמות. בחר אחת:</p>
              {options.map((o) => <Btn key={o.to} disabled={busy} onClick={() => void request(o.to, o.name)}>{o.name} · <span dir="ltr">{o.to}</span></Btn>)}
            </div>
          )}
          <input aria-label="מספר לחיוג" placeholder="או מספר: 050-0000000" dir="ltr" inputMode="tel" value={to} onChange={(e) => setTo(e.target.value)} className="min-h-11 rounded-lg border border-border bg-background px-3" />
          <input aria-label="מטרת השיחה" placeholder="מטרת השיחה (למשל קביעת תור)" value={purpose} onChange={(e) => setPurpose(e.target.value)} className="min-h-11 rounded-lg border border-border bg-background px-3" />
          <Btn variant="primary" disabled={busy || !to.trim()} onClick={() => void request(to)}><ShieldCheck className="size-4" /> בקש אישור לחיוג</Btn>
        </div>
      ) : (
        <div role="alertdialog" aria-label="אישור חיוג" className="space-y-2 rounded-xl border-2 border-primary p-3">
          <p>מאיה תחייג אל {approval.name ? <b>{approval.name} · </b> : null}<b dir="ltr">{approval.to}</b>{purpose ? ` · ${purpose}` : ""}</p>
          <p className="text-xs text-muted-foreground">האישור תקף עוד {left} שניות.</p>
          <div className="grid grid-cols-2 gap-2">
            <Btn variant="primary" disabled={busy} onClick={() => void confirm()}><PhoneCall className="size-4" /> אשר וחייג</Btn>
            <Btn disabled={busy} onClick={() => setApproval(null)}><PhoneOff className="size-4" /> בטל</Btn>
          </div>
        </div>
      )}
      </>)}
    </div>
  );
}

function Settings({ data, busy, onSave }: { data: TelOverview; busy: boolean; onSave: (s: TelOverview["settings"]) => void }) {
  const [s, setS] = useState(data.settings);
  useEffect(() => setS(data.settings), [data.settings]);
  const field = "min-h-11 w-full rounded-lg border border-border bg-background px-3";
  return (
    <div className="space-y-3">
      <label className="block text-sm">המספר שלי (לשם מועברות שיחות שאישרת)<input dir="ltr" inputMode="tel" value={s.ownerNumber} onChange={(e) => setS({ ...s, ownerNumber: e.target.value })} className={field} /></label>
      <label className="block text-sm">המספר של מאיה (מספר הטלפוניה)<input dir="ltr" inputMode="tel" value={s.mayaNumber} onChange={(e) => setS({ ...s, mayaNumber: e.target.value })} className={field} /></label>
      <label className="block text-sm">מזהה סוכנת הטלפון ב-ElevenLabs (agent_...)<input dir="ltr" value={s.phoneAgentId ?? ""} onChange={(e) => setS({ ...s, phoneAgentId: e.target.value.trim() })} className={field} /></label>
      <label className="block text-sm">התראות על הודעות<select value={s.messageNotify ?? "urgent"} onChange={(e) => setS({ ...s, messageNotify: e.target.value as "urgent" | "all" })} className={field}><option value="urgent">רק דחופות (ואנשי קשר VIP)</option><option value="all">כל הודעה</option></select></label>
      <p className="text-xs text-muted-foreground">החלפת מספר: משנים כאן את המספר של מאיה, ובספק משייכים את המספר החדש לאותו חיבור ולאותה סוכנת. אין צורך בשינוי קוד.</p>
      <label className="block text-sm">קווים שמפנים אל מאיה (למשל Partner), מופרדים בפסיק<input dir="ltr" value={s.forwardingNumbers.join(", ")} onChange={(e) => setS({ ...s, forwardingNumbers: e.target.value.split(",").map((x) => x.trim()).filter(Boolean) })} className={field} /></label>
      <p className="text-xs text-muted-foreground">שיחה שהופנתה מאחד הקווים האלה, או מהמספר שלך, לא תועבר אליך בחזרה. כך נמנעת לולאה.</p>
      <Btn variant="primary" disabled={busy} onClick={() => onSave(s)}>שמור הגדרות</Btn>
      <dl className="grid grid-cols-2 gap-1 rounded-xl bg-muted p-3 text-sm">
        <dt>שיחות במקביל</dt><dd>{data.limits.maxConcurrent}</dd>
        <dt>שיחות ביום</dt><dd>{data.limits.callsPerDay}</dd>
        <dt>משך שיחה מרבי</dt><dd>{Math.round(data.limits.maxCallSec / 60)} דקות</dd>
        <dt>תקציב חודשי</dt><dd>${data.limits.monthlyBudgetUsd}</dd>
        <dt>חיוגים ביום</dt><dd>{data.limits.dialsPerDay}</dd>
        <dt>שמירת תמלולים</dt><dd>{data.limits.retentionDays} יום</dd>
      </dl>
      <p className="text-xs text-muted-foreground">המגבלות קבועות בשרת. מחירי הספקים הם הערכה עד לאימות רשמי.</p>
    </div>
  );
}

const HEALTH_LABEL: Record<string, string> = {
  auth_failures: "בקשות עם טוקן או חתימה שגויים", message_lost: "שיחה בלי הודעה", tool_unknown_call: "הכלי לא זיהה שיחה",
  post_call_missing: "לא התקבל דוח סיום שיחה", calls_while_off: "שיחות הגיעו כשהשירות כבוי", config_broken: "השירות פעיל אבל ההגדרות חסרות",
};
const READY_LABEL: Record<string, string> = { toolToken: "טוקן כלים בשרת", webhookSecret: "סוד חתימה בשרת", mayaNumber: "מספר מאיה", phoneAgentId: "מזהה סוכנת" };
function HealthCard({ health, enabled }: { health: TelHealth; enabled: boolean }) {
  const notReady = Object.entries(health.readiness).filter(([, ok]) => !ok).map(([k]) => READY_LABEL[k] ?? k);
  const when = (t?: number) => (t ? new Date(t).toLocaleString("he-IL", { dateStyle: "short", timeStyle: "short" }) : "עוד לא");
  if (!enabled && notReady.length === 0 && health.issues.length === 0) return null;
  return (
    <section aria-label="תקינות" className={cn("space-y-1 rounded-xl border p-3 text-sm", health.issues.length || (enabled && notReady.length) ? "border-destructive/40" : "border-border")}>
      <p className="font-medium">תקינות</p>
      {notReady.length > 0 && <p className="text-xs text-muted-foreground">לא מוכן: {notReady.join(", ")}.</p>}
      {health.issues.map((i) => <p key={i.kind} className="text-xs text-destructive">{HEALTH_LABEL[i.kind] ?? i.kind} · {i.count} פעמים · אחרון: {when(i.last)}</p>)}
      <p className="text-xs text-muted-foreground">פתיחת שיחה: {when(health.lastOk.init)} · הודעה: {when(health.lastOk.tool)} · דוח סיום: {when(health.lastOk.post)}</p>
    </section>
  );
}
