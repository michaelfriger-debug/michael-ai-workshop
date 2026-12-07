import { useCallback, useEffect, useRef, useState } from "react";
import { Headphones, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Btn } from "@/components/app/ui";
import {
  ApiError,
  getTelHistory,
  getTelHistoryAudio,
  getTelHistoryItem,
  telHistoryDelete,
  type TelDeletePlan,
  type TelHistoryItem,
  type TelHistoryRow,
} from "@/lib/api";
import { cn } from "@/lib/utils";

const fmtTime = (t: number) =>
  t ? new Date(t).toLocaleString("he-IL", { dateStyle: "short", timeStyle: "short" }) : "-";
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
const errMsg = (e: unknown, f: string) => (e instanceof ApiError ? e.message : f);
const SOURCE: Record<string, string> = { web: "דפדפן", phone: "טלפון", other: "אחר" };
const STATUS: Record<string, string> = {
  done: "הסתיימה",
  failed: "נכשלה",
  "in-progress": "מתנהלת",
  processing: "בעיבוד",
  initiated: "התחילה",
  unknown: "לא ידוע",
};

/** Owner-only call history from ElevenLabs. Recordings are streamed through the server into a temporary in-memory blob: no link, key or file is kept. */
export function CallHistory({
  enabled,
  deleteEnabled,
}: {
  enabled: boolean;
  deleteEnabled: boolean;
}) {
  const [agent, setAgent] = useState<"browser" | "phone">("browser");
  const [rows, setRows] = useState<TelHistoryRow[]>([]);
  const [next, setNext] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const seq = useRef(0);

  const load = useCallback(async (a: "browser" | "phone", cursor = "") => {
    const my = ++seq.current;
    setLoading(true);
    setError(null);
    try {
      const r = await getTelHistory(a, cursor);
      if (my !== seq.current) return; // a newer request (other tab) won
      setRows((old) => (cursor ? [...old, ...r.rows] : r.rows));
      setNext(r.nextCursor);
    } catch (e) {
      if (my === seq.current) setError(errMsg(e, "טעינת ההיסטוריה נכשלה"));
    } finally {
      if (my === seq.current) setLoading(false);
    }
  }, []);
  useEffect(() => {
    if (!enabled) return;
    setRows([]);
    setNext("");
    setOpenId(null);
    void load(agent);
  }, [agent, enabled, load]);

  if (!enabled)
    return (
      <p className="rounded-xl border border-border p-3 text-sm text-muted-foreground">
        היסטוריית השיחות והקלטות כבויה בשרת. הפעלה היא החלטה נפרדת שלך.
      </p>
    );
  return (
    <section aria-label="היסטוריית שיחות" className="space-y-3">
      <div className="flex gap-1" role="group" aria-label="סוג שיחות">
        {(["browser", "phone"] as const).map((a) => (
          <button
            key={a}
            aria-pressed={agent === a}
            onClick={() => setAgent(a)}
            className={cn(
              "min-h-11 rounded-lg px-3 text-sm",
              agent === a ? "bg-accent font-medium" : "hover:bg-accent/60",
            )}
          >
            {a === "browser" ? "דפדפן" : "טלפון"}
          </button>
        ))}
      </div>
      {error && (
        <p
          role="alert"
          className="rounded-lg border border-destructive/40 p-3 text-sm text-destructive"
        >
          {error}
        </p>
      )}
      {!error && !loading && rows.length === 0 && (
        <p className="text-sm text-muted-foreground">אין שיחות להצגה.</p>
      )}
      <ul className="space-y-2">
        {rows.map((r) => (
          <li key={r.id} className="rounded-xl border border-border">
            <button
              className="flex min-h-11 w-full items-center gap-3 p-3 text-start"
              aria-expanded={openId === r.id}
              onClick={() => setOpenId(openId === r.id ? null : r.id)}
            >
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">{r.title || "שיחה ללא כותרת"}</p>
                <p className="text-xs text-muted-foreground">
                  {fmtTime(r.startedAt)} · {mmss(r.durationSec)} · {SOURCE[r.source] ?? r.source} ·{" "}
                  {STATUS[r.status] ?? r.status}
                  {r.hasMessage ? " · יש הודעה" : ""}
                </p>
              </div>
            </button>
            {openId === r.id && <HistoryDetail id={r.id} deleteEnabled={deleteEnabled} />}
          </li>
        ))}
      </ul>
      {loading && <p className="text-sm text-muted-foreground">טוען…</p>}
      {next && !loading && (
        <Btn variant="ghost" onClick={() => void load(agent, next)}>
          טען עוד
        </Btn>
      )}
    </section>
  );
}

function HistoryDetail({ id, deleteEnabled }: { id: string; deleteEnabled: boolean }) {
  const [item, setItem] = useState<TelHistoryItem | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioBusy, setAudioBusy] = useState(false);
  const [plan, setPlan] = useState<TelDeletePlan | null>(null);
  useEffect(() => {
    let live = true;
    setItem(null);
    setError(null);
    getTelHistoryItem(id)
      .then((x) => {
        if (live) setItem(x);
      })
      .catch((e) => {
        if (live) setError(errMsg(e, "טעינת השיחה נכשלה"));
      });
    return () => {
      live = false;
    };
  }, [id]);
  useEffect(
    () => () => {
      if (audioUrl) URL.revokeObjectURL(audioUrl);
    },
    [audioUrl],
  ); // temporary blob URL is released when replaced or closed
  const listen = async () => {
    if (audioBusy) return;
    setAudioBusy(true);
    try {
      setAudioUrl(URL.createObjectURL(await getTelHistoryAudio(id)));
    } catch (e) {
      toast.error(errMsg(e, "ההקלטה לא נטענה"));
    } finally {
      setAudioBusy(false);
    }
  };
  const prepare = async () => {
    try {
      setPlan(await telHistoryDelete(id, false));
    } catch (e) {
      toast.error(errMsg(e, "הכנת המחיקה נכשלה"));
    }
  };
  const really = async () => {
    if (
      !window.confirm(
        "למחוק את השיחה, ההקלטה והתמלול ב-ElevenLabs וגם את ההודעה כאן? אי אפשר לשחזר.",
      )
    )
      return;
    try {
      const r = await telHistoryDelete(id, true);
      setPlan(r);
      if (r.deleted) {
        toast.success("השיחה נמחקה");
        setItem(null);
      }
    } catch (e) {
      toast.error(errMsg(e, "המחיקה נכשלה"));
    }
  };
  if (error)
    return (
      <p role="alert" className="border-t border-border p-3 text-sm text-destructive">
        {error}
      </p>
    );
  if (!item)
    return <p className="border-t border-border p-3 text-sm text-muted-foreground">טוען…</p>;
  return (
    <div className="space-y-3 border-t border-border p-3">
      {item.summary && (
        <div className="space-y-1">
          <p className="text-sm">{item.summary}</p>
          {item.summaryTranslated && <p className="text-xs text-muted-foreground">הסיכום תורגם אוטומטית לעברית; התמלול המקורי למטה ללא שינוי.</p>}
        </div>
      )}
      <div>
        {item.hasAudio ? (
          audioUrl ? (
            <audio controls src={audioUrl} className="w-full" aria-label="הקלטת השיחה" />
          ) : (
            <Btn variant="ghost" disabled={audioBusy} onClick={() => void listen()}>
              <Headphones className="me-1 size-4" aria-hidden />
              {audioBusy ? "טוען הקלטה…" : "האזן להקלטה"}
            </Btn>
          )
        ) : (
          <p className="text-sm text-muted-foreground">
            {item.audioDeleted ? "ההקלטה נמחקה." : "אין הקלטה לשיחה הזו."}
          </p>
        )}
      </div>
      {item.hasTranscript ? (
        <ol className="space-y-1" aria-label="תמלול">
          {item.transcript.map((t, i) => (
            <li key={i} className="text-sm">
              <span className="text-xs text-muted-foreground">
                {t.role === "agent" ? "מאיה" : "מתקשר"} · {mmss(Math.round(t.t))}
              </span>
              <br />
              {t.text}
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-sm text-muted-foreground">
          {item.transcriptDeleted ? "התמלול נמחק." : "אין תמלול לשיחה הזו."}
        </p>
      )}
      <div className="space-y-2">
        <Btn variant="ghost" onClick={() => void prepare()}>
          <Trash2 className="me-1 size-4" aria-hidden />
          מה יימחק?
        </Btn>
        {plan && (
          <div className="rounded-lg bg-muted p-3 text-sm">
            <p>
              יימחקו ב-ElevenLabs: {plan.plan.elevenlabs.audio ? "הקלטה, " : ""}תמלול ופרטי השיחה.
              כאן יימחקו: {plan.plan.local.messages} הודעות, {plan.plan.local.calls} שיחות.
            </p>
            {plan.deleted ? (
              <p className="mt-1">נמחק.</p>
            ) : plan.deleteEnabled || deleteEnabled ? (
              <Btn variant="danger" onClick={() => void really()}>
                מחק לצמיתות
              </Btn>
            ) : (
              <p className="mt-1 text-muted-foreground">
                מחיקה אמיתית עדיין לא מופעלת בשרת. לא נמחק דבר.
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
