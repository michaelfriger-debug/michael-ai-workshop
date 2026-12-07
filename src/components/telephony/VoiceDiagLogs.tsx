import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Copy, Trash2 } from "lucide-react";
import { Btn } from "@/components/app/ui";
import { telVoiceDiagClear, telVoiceDiagList, telVoiceDiagSwitch, ApiError, type TelVoiceDiagList, type TelVoiceDiagSession } from "@/lib/api";
import { VERDICT_LABEL, diagText } from "@/lib/voice-diagnostics";
import { cn } from "@/lib/utils";

const TRANSPORT = { webrtc: "WebRTC", websocket: "WebSocket (גיבוי)", none: "לא התחבר" } as const;
const ENV = { "android-chrome": "Chrome באנדרואיד", "android-other": "דפדפן אחר באנדרואיד", ios: "iPhone/iPad", "desktop-chrome": "Chrome במחשב", "desktop-other": "דפדפן אחר במחשב" } as const;
const fmt = (t: number) => new Date(t).toLocaleString("he-IL", { dateStyle: "short", timeStyle: "medium" });

/** Admin view of the diagnostic reports of browser calls (settings tab). Read-only data, switch and clear. Safe codes only. */
export function VoiceDiagLogs({ enabled, onChanged }: { enabled: boolean; onChanged: () => void }) {
  const [list, setList] = useState<TelVoiceDiagList | null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(async () => {
    try { setList(await telVoiceDiagList()); } catch (e) { toast.error(e instanceof ApiError ? e.message : "טעינת האבחון נכשלה"); }
  }, []);
  useEffect(() => { if (enabled) void refresh(); else setList(null); }, [enabled, refresh]);
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    if (busy) return; setBusy(true);
    try { await fn(); toast.success(ok); onChanged(); await refresh(); } catch (e) { toast.error(e instanceof ApiError ? e.message : "הפעולה נכשלה"); } finally { setBusy(false); }
  };
  const copy = async (x: TelVoiceDiagSession) => {
    try { await navigator.clipboard.writeText(diagText({ transport: x.transport, audio: x.audio, mic: x.mic, outputs: x.outputs, events: x.events, callId: x.callId, chunkMetric: x.chunkMetric })); toast.success("הועתק"); } catch { toast.error("ההעתקה נכשלה"); }
  };
  return (
    <section aria-label="אבחון קול" className="space-y-3 rounded-xl border border-border p-3">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="font-medium">אבחון שיחות דפדפן</p>
          <p className="text-xs text-muted-foreground">מתי יש שיחה בלי קול. נשמרים רק קודים: בלי הקלטה, תמלול, טוקנים או פרטים אישיים. נשמר עד {list?.retentionDays ?? 3} ימים, עד {list?.maxSessions ?? 30} שיחות. כיבוי מוחק הכול. המדידה נעשית בדפדפן ולא ברמקול עצמו: זו אינדיקציה לחשד, לא הוכחה למה שנשמע.</p>
        </div>
        <Btn disabled={busy} variant={enabled ? "outline" : "primary"} onClick={() => { if (!enabled || window.confirm("לכבות את האבחון ולמחוק את מה שנשמר?")) void run(() => telVoiceDiagSwitch(!enabled), enabled ? "האבחון כובה והנתונים נמחקו" : "האבחון הופעל"); }} className="min-h-11">{enabled ? "כבה אבחון" : "הפעל אבחון"}</Btn>
      </div>
      {enabled && list && (
        <>
          {list.sessions.length === 0 && <p className="text-sm text-muted-foreground">אין עדיין דוחות. הם נשלחים בסוף כל שיחת דפדפן.</p>}
          <ul className="space-y-2">
            {list.sessions.map((x) => (
              <li key={`${x.at}-${x.callId}`} className="rounded-lg border border-border p-3 text-sm">
                <p className={cn("font-medium", x.verdict === "ok" ? "text-foreground" : "text-destructive")}>{VERDICT_LABEL[x.verdict]}</p>
                <p className="text-xs text-muted-foreground">{fmt(x.at)} · {TRANSPORT[x.transport]} · {ENV[x.env]} · {x.seconds} שנ'</p>
                <p className="mt-1 break-all text-xs" dir="ltr">{x.callId || "no conversation id"}</p>
                <details className="mt-1">
                  <summary className="min-h-11 cursor-pointer py-2 text-xs">אירועים ({x.events.length})</summary>
                  <ol className="max-h-40 space-y-0.5 overflow-auto rounded bg-muted p-2 text-xs" dir="ltr">{x.events.map((e, i) => <li key={i}>{e.t.toFixed(1)}s {e.ev}{e.d ? ` ${e.d}` : ""}</li>)}</ol>
                </details>
                <Btn onClick={() => void copy(x)} className="mt-1 min-h-11 w-full"><Copy className="size-4" aria-hidden /> העתק</Btn>
              </li>
            ))}
          </ul>
          {list.sessions.length > 0 && <Btn disabled={busy} onClick={() => { if (window.confirm("למחוק את כל דוחות האבחון?")) void run(telVoiceDiagClear, "הדוחות נמחקו"); }} className="min-h-11 w-full"><Trash2 className="size-4" aria-hidden /> מחק דוחות</Btn>}
        </>
      )}
    </section>
  );
}
