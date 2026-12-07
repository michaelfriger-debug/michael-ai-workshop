import { useRef, useState } from "react";
import { Mic, MicOff, PhoneOff } from "lucide-react";
import { Btn } from "@/components/app/ui";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useHermesVoice } from "@/hooks/use-hermes-voice";
import { VoiceDiagnostics } from "@/components/app/VoiceDiagnostics";
import { sendVoiceDiag } from "@/lib/api";

const mmss = (s: number) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;

/**
 * "דבר עם מאיה" (the Hermes voice agent, spoken name Maya): real-time voice conversation in a bottom sheet (mobile first).
 * Browser call only (phone mic + speaker, WebRTC first so Chrome cancels the echo). Completely separate from the SIP phone
 * service: its own server switch (data/voice-on) and limits; it never touches telephony state.
 * variant="card": a full section with an explanation (telephony page); default: the small pill button.
 */
export function HermesVoiceTalk({ variant = "pill", diagUpload = false }: { variant?: "pill" | "card"; diagUpload?: boolean }) {
  const [open, setOpen] = useState(false);
  // The report goes to the server only while the admin switch is ON (the page tells us). It is sent once, when the call ends.
  const upload = useRef(diagUpload);
  upload.current = diagUpload;
  const v = useHermesVoice({ onReport: (r) => { if (upload.current) sendVoiceDiag(r); } });
  const busy = v.status === "connecting" || v.status === "connected";
  const label = v.status === "connecting" ? "מתחבר…" : v.status === "connected" ? (v.mode === "speaking" ? "מאיה מדברת" : "מאיה מקשיבה") : v.off ? "השירות הקולי עדיין לא הופעל" : v.status === "error" ? "שגיאה" : "מוכן";
  const close = () => { void v.end(); setOpen(false); };

  return (
    <>
      {variant === "card" ? (
        <section aria-label="שיחת דפדפן עם מאיה" className="flex flex-wrap items-center gap-3 rounded-xl border border-border p-3">
          <Mic className="size-5 text-primary" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="font-medium">שיחת דפדפן עם מאיה</p>
            <p className="text-xs text-muted-foreground">מהמיקרופון והרמקול של הטלפון, בלי אוזניות. נפרד משירות הטלפון (SIP), שנשאר כבוי עד שהמספר יאושר.</p>
          </div>
          <Btn variant="primary" onClick={() => { setOpen(true); void v.start(); }} className="min-h-11"><Mic className="size-4" aria-hidden /> דבר עם מאיה</Btn>
        </section>
      ) : (
      <div className="px-3 pb-1 pt-2">
        <button type="button" onClick={() => { setOpen(true); void v.start(); }} className="inline-flex min-h-11 items-center gap-2 rounded-full border border-border px-4 text-sm font-medium hover:bg-accent">
          <Mic className="size-4" aria-hidden /> דבר עם מאיה
        </button>
      </div>
      )}
      <Sheet open={open} onOpenChange={(o) => { if (!o) close(); }}>
        <SheetContent side="bottom" dir="rtl" className="rounded-t-2xl px-4 pt-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          <SheetHeader className="pr-10 text-start">
            <SheetTitle>שיחה קולית עם מאיה</SheetTitle>
            <SheetDescription>בינה מלאכותית. מקסימום {Math.round(v.maxSeconds / 60)} דקות בשיחה.</SheetDescription>
          </SheetHeader>
          <div className="mt-5 space-y-4 text-center" role="status" aria-live="polite">
            <div className="text-lg font-semibold">{label}</div>
            <div className="text-3xl tabular-nums" dir="ltr">{mmss(v.seconds)}</div>
            <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden><div className="h-full bg-primary transition-all" style={{ width: `${Math.min(100, (v.seconds / v.maxSeconds) * 100)}%` }} /></div>
            <div className="text-sm text-muted-foreground">{v.status === "connected" ? (v.muted ? "המיקרופון מושתק" : "המיקרופון פעיל") : v.status === "connecting" ? "מבקש גישה למיקרופון…" : ""}</div>
            {v.warn && (
              <div role="alert" className="rounded-lg border border-border bg-muted p-3 text-sm">
                נותרו {Math.max(0, Math.ceil((v.maxSeconds - v.seconds) / 60))} דקות לשיחה.
                {v.canExtend && <button type="button" disabled={v.extending} onClick={() => void v.extend()} className="mt-2 block min-h-11 w-full rounded-md border border-border font-medium hover:bg-accent disabled:opacity-60">{v.extending ? "מאריך…" : "הארך עד 60 דקות (אישור ידני)"}</button>}
              </div>
            )}
            {v.error && !v.off && <p role="alert" className="text-sm text-destructive">{v.error}</p>}
            {v.status === "connected" && (
              <p className="text-xs text-muted-foreground">
                {v.transport === "webrtc" ? "חיבור WebRTC: ביטול הד פעיל, אפשר לדבר דרך הרמקול." : "חיבור גיבוי (WebSocket): ברמקול מאיה עלולה להיקטע. מומלץ אוזניות."}
                {" "}אפשר לקטוע את מאיה בכל רגע: פשוט מדבר.
              </p>
            )}
            {v.remainingToday !== null && v.status !== "idle" && <p className="text-xs text-muted-foreground">שיחות שנותרו היום: {v.remainingToday}</p>}
            <VoiceDiagnostics diag={v.diag} transport={v.transport} />
          </div>
          <div className="mt-5 flex gap-3">
            {v.status === "connected" && (
              <Btn onClick={v.toggleMute} aria-label={v.muted ? "בטל השתקה" : "השתק מיקרופון"} className="flex-1">
                {v.muted ? <MicOff className="size-5" /> : <Mic className="size-5" />} {v.muted ? "בטל השתקה" : "השתק"}
              </Btn>
            )}
            {busy ? (
              <Btn variant="danger" onClick={close} className="flex-1"><PhoneOff className="size-5" /> סיים שיחה</Btn>
            ) : (
              <>
                {!v.off && <Btn variant="primary" onClick={() => void v.start()} className="flex-1"><Mic className="size-5" /> {v.status === "error" ? "נסה שוב" : "התחל שיחה"}</Btn>}
                <Btn onClick={close} className="flex-1">סגור</Btn>
              </>
            )}
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
