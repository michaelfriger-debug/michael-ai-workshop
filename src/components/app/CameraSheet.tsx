import { useEffect, useRef, useState } from "react";
import { Camera, RefreshCw, X } from "lucide-react";
import { cn } from "@/lib/utils";

const QUICK: { label: string; prompt: string }[] = [
  { label: "מה זה?", prompt: "מה אתה רואה בתמונה? תאר בקצרה ובבירור." },
  { label: "קרא ותרגם", prompt: "קרא את כל הטקסט שבתמונה ותרגם אותו לעברית. אם הוא כבר בעברית, תסכם אותו." },
  { label: "הסבר", prompt: "הסבר לי מה זה, למה זה משמש מה חשוב לדעת עליו." },
  { label: "פתור", prompt: "יש בתמונה שאלה או תרגיל. פתור אותו שלב אחר שלב והסבר בקצרה." },
  { label: "רק צלם", prompt: "" },
];

/** Full-screen live camera: pick a quick question (or type one), tap the shutter, and the photo is sent to the chat with it. */
export function CameraSheet({ onClose, onCapture }: { onClose: () => void; onCapture: (file: File, prompt: string) => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [facing, setFacing] = useState<"environment" | "user">("environment");
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);
  const [quick, setQuick] = useState(0);
  const [custom, setCustom] = useState("");

  useEffect(() => {
    let cancelled = false;
    setReady(false);
    setError("");
    streamRef.current?.getTracks().forEach((t) => t.stop());
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error("unsupported");
        const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: facing }, width: { ideal: 1920 } }, audio: false });
        if (cancelled) { s.getTracks().forEach((t) => t.stop()); return; }
        streamRef.current = s;
        const v = videoRef.current;
        if (v) { v.srcObject = s; await v.play().catch(() => { /* autoplay blocked, controls not needed */ }); }
        setReady(true);
      } catch (e) {
        const name = e instanceof DOMException ? e.name : "";
        setError(name === "NotAllowedError" ? "אין הרשאה למצלמה. אפשר אותה בהגדרות הדפדפן ונסה שוב." : name === "NotFoundError" ? "לא נמצאה מצלמה במכשיר." : "המצלמה לא זמינה בדפדפן הזה.");
      }
    })();
    return () => { cancelled = true; };
  }, [facing]);
  useEffect(() => () => { streamRef.current?.getTracks().forEach((t) => t.stop()); }, []);

  const shoot = () => {
    const v = videoRef.current;
    if (!v || !v.videoWidth) return;
    const k = Math.min(1, 1600 / Math.max(v.videoWidth, v.videoHeight));
    const c = document.createElement("canvas");
    c.width = Math.round(v.videoWidth * k); c.height = Math.round(v.videoHeight * k);
    c.getContext("2d")!.drawImage(v, 0, 0, c.width, c.height);
    c.toBlob((b) => {
      if (!b) return;
      const stamp = new Date().toTimeString().slice(0, 8).replace(/:/g, "");
      onCapture(new File([b], `camera-${stamp}.jpg`, { type: "image/jpeg" }), custom.trim() || QUICK[quick]!.prompt);
    }, "image/jpeg", 0.85);
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black text-white" role="dialog" aria-label="מצלמה">
      <div className="flex items-center justify-between p-3">
        <button type="button" onClick={onClose} aria-label="סגור מצלמה" className="grid size-11 place-items-center rounded-full bg-white/15"><X className="size-5" /></button>
        <button type="button" onClick={() => setFacing((f) => (f === "environment" ? "user" : "environment"))} aria-label="החלף מצלמה" className="grid size-11 place-items-center rounded-full bg-white/15"><RefreshCw className="size-5" /></button>
      </div>

      <div className="relative flex min-h-0 flex-1 items-center justify-center">
        {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
        <video ref={videoRef} playsInline muted className={cn("max-h-full max-w-full object-contain", !ready && "invisible")} />
        {error && <p className="absolute inset-x-6 text-center text-sm">{error}</p>}
        {!error && !ready && <p className="absolute text-sm text-white/70">פותח מצלמה…</p>}
      </div>

      <div className="space-y-3 p-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <div className="flex flex-wrap justify-center gap-2">
          {QUICK.map((q, i) => (
            <button key={q.label} type="button" onClick={() => { setQuick(i); setCustom(""); }} aria-pressed={!custom && quick === i}
              className={cn("min-h-11 rounded-full border px-4 text-sm", !custom && quick === i ? "border-white bg-white text-black" : "border-white/40")}>
              {q.label}
            </button>
          ))}
        </div>
        <input value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="או שאל משהו משלך על מה שרואים"
          aria-label="שאלה חופשית" className="min-h-11 w-full rounded-full border border-white/30 bg-white/10 px-4 text-base text-white placeholder:text-white/50 outline-none" />
        <div className="flex justify-center">
          <button type="button" onClick={shoot} disabled={!ready} aria-label="צלם"
            className="grid size-16 place-items-center rounded-full border-4 border-white bg-white/20 disabled:opacity-40"><Camera className="size-7" /></button>
        </div>
      </div>
    </div>
  );
}
