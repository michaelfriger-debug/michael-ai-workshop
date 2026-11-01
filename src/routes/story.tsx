import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { AlertCircle, Check, Clapperboard, ImagePlus, Loader2, Pause, Play, Plus, RefreshCw, Trash2, Wand2 } from "lucide-react";
import { PageHeader } from "@/components/app/PageHeader";
import { SequenceBuilder, type SeqClip } from "@/components/app/SequenceBuilder";
import { createVideo, getVideo, getVideoLastFrame, getVideoModels, planStoryScenes, videoPricePerSecond, type VideoModel } from "@/lib/api";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/story")({
  head: () => ({
    meta: [
      { title: "סיפור לסרט · Michael AI" },
      { name: "description", content: "סוכן שהופך סיפור לסרט: אוטומטי או עם אישור אחרי כל סצנה" },
    ],
  }),
  component: StoryPage,
});

// ---------- Types + storage (this browser only) ----------
const STORE_KEY = "michael-ai-story-v1";
type SceneStatus = "idle" | "generating" | "review" | "approved" | "failed";
type Scene = {
  id: string; prompt: string; status: SceneStatus;
  jobId?: string | undefined; url?: string | undefined; expiresAt?: number | undefined;
  cost?: number | undefined; error?: string | undefined; startedAt?: number | undefined;
};
type Story = {
  text: string; count: number; modelId: string;
  duration: number | null; aspect: string | null; resolution: string | null;
  audio: boolean; continuity: boolean; mode: "auto" | "step"; cap: string;
  scenes: Scene[]; phase: "idle" | "running" | "paused"; extraSpent: number;
  startImage: string; endImage: string;
};
const EMPTY: Story = {
  text: "", count: 4, modelId: "", duration: null, aspect: null, resolution: null,
  audio: false, continuity: true, mode: "step", cap: "", scenes: [], phase: "idle", extraSpent: 0, startImage: "", endImage: "",
};
function load(): Story {
  try {
    const v = JSON.parse(localStorage.getItem(STORE_KEY) || "null") as Story | null;
    if (!v || !Array.isArray(v.scenes)) return EMPTY;
    // never resume spending by itself after a reload
    return { ...EMPTY, ...v, phase: v.phase === "running" ? "paused" : v.phase };
  } catch { return EMPTY; }
}
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random()));
/** Shrinks an uploaded image to max 1280px JPEG so it is light to store and send. */
function shrinkImage(f: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(f);
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, 1280 / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL("image/jpeg", 0.88));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("קריאת התמונה נכשלה")); };
    img.src = url;
  });
}
const usd = (n: number) => `$${n < 0.1 ? n.toFixed(3) : n.toFixed(2)}`;
const STATUS_TXT: Record<SceneStatus, string> = {
  idle: "בתור", generating: "מייצר…", review: "ממתין לאישור שלך", approved: "אושר", failed: "נכשל",
};

function Chips<T extends string | number>({ label, options, value, onChange, disabled }: {
  label: string; options: T[]; value: T | null; onChange: (v: T) => void; disabled?: boolean;
}) {
  if (!options.length) return null;
  return (
    <div>
      <div className="mb-1.5 mt-3 text-sm text-muted-foreground">{label}</div>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <button key={String(o)} type="button" disabled={disabled} onClick={() => onChange(o)} aria-pressed={value === o}
            className={cn("min-h-11 rounded-lg border border-border px-3 text-sm hover:bg-accent disabled:opacity-50", value === o && "border-primary bg-accent font-medium")}>
            {String(o)}
          </button>
        ))}
      </div>
    </div>
  );
}

function StoryPage() {
  const [st, setSt] = useState<Story>(EMPTY);
  const [loaded, setLoaded] = useState(false);
  const [models, setModels] = useState<VideoModel[]>([]);
  const [planning, setPlanning] = useState(false);
  const [seqOrder, setSeqOrder] = useState<string[]>([]);
  const stRef = useRef<Story>(EMPTY);
  const framesRef = useRef<Record<string, string>>({});
  const startingRef = useRef(false);

  useEffect(() => { const s = load(); stRef.current = s; setSt(s); setLoaded(true); }, []);
  useEffect(() => {
    stRef.current = st;
    if (!loaded) return;
    try { localStorage.setItem(STORE_KEY, JSON.stringify(st)); } catch { /* storage full */ }
  }, [st, loaded]);

  const patch = (p: Partial<Story>) => setSt((s) => ({ ...s, ...p }));
  const patchScene = (id: string, p: Partial<Scene>) =>
    setSt((s) => ({ ...s, scenes: s.scenes.map((x) => (x.id === id ? { ...x, ...p } : x)) }));

  // ---------- Models ----------
  const pickModel = (m: VideoModel, keep?: Story) => {
    const base = keep ?? stRef.current;
    patch({
      modelId: m.id,
      duration: m.supported_durations?.[0] ?? null,
      aspect: m.supported_aspect_ratios?.[0] ?? null,
      resolution: m.supported_resolutions?.[0] ?? null,
      audio: false,
      continuity: base.continuity && !!m.supported_frame_images?.includes("first_frame"),
    });
  };
  useEffect(() => {
    getVideoModels()
      .then((list) => {
        const sorted = [...list].sort((a, b) => (videoPricePerSecond(a) ?? 99) - (videoPricePerSecond(b) ?? 99));
        setModels(sorted);
        const cur = stRef.current;
        if (!cur.modelId && sorted[0]) pickModel(sorted[0], cur);
      })
      .catch((e) => toast.error(e instanceof Error ? e.message : "טעינת מודלי הווידאו נכשלה"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const model = useMemo(() => models.find((m) => m.id === st.modelId), [models, st.modelId]);
  const canFrame = !!model?.supported_frame_images?.includes("first_frame");
  const canLast = !!model?.supported_frame_images?.includes("last_frame");
  const pps = model ? videoPricePerSecond(model, st.resolution ?? undefined, st.audio) : null;
  const perScene = pps != null && st.duration ? pps * st.duration : null;
  const spent = st.extraSpent + st.scenes.reduce((s, x) => s + (x.cost ?? 0), 0);
  const left = st.scenes.filter((x) => x.status === "idle" || x.status === "generating").length;
  const capNum = Number(st.cap) > 0 ? Number(st.cap) : null;
  const started = st.scenes.some((x) => x.status !== "idle");
  const allDone = st.scenes.length > 0 && st.scenes.every((x) => x.status === "approved");

  // ---------- Plan the story into scenes ----------
  const plan = async () => {
    const text = st.text.trim();
    if (!text) { toast.error("כתוב סיפור קודם"); return; }
    if (started && !window.confirm("לפרק מחדש? הסצנות הקיימות יוחלפו (סרטונים שכבר נוצרו יישארו בדף הסרטונים).")) return;
    setPlanning(true);
    try {
      const prompts = await planStoryScenes(text, Math.max(2, Math.min(12, st.count)), st.duration, { start: !!st.startImage, end: !!st.endImage });
      framesRef.current = {};
      patch({ scenes: prompts.map((p) => ({ id: uid(), prompt: p, status: "idle" as const })), phase: "idle", extraSpent: 0 });
      toast.success(`הסיפור פורק ל־${prompts.length} סצנות. אפשר לערוך כל פרומפט.`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "הפירוק נכשל");
    } finally {
      setPlanning(false);
    }
  };

  // ---------- Runner: starts the next scene when nothing is busy ----------
  useEffect(() => {
    if (st.phase !== "running" || startingRef.current || !model) return;
    if (st.scenes.some((x) => x.status === "generating" || x.status === "review" || x.status === "failed")) return;
    const i = st.scenes.findIndex((x) => x.status === "idle");
    if (i < 0) { patch({ phase: "idle" }); return; }
    const cap = Number(st.cap) > 0 ? Number(st.cap) : null;
    if (cap != null && perScene != null && spent + perScene > cap) {
      patch({ phase: "paused" });
      toast(`הגעת לתקרת העלות (${usd(cap)}). הסוכן נעצר.`);
      return;
    }
    const sc = st.scenes[i]!;
    const prev = i > 0 ? st.scenes[i - 1] : undefined;
    const isLast = i === st.scenes.length - 1;
    startingRef.current = true;
    void (async () => {
      try {
        let frame: string | undefined;
        if (i === 0 && st.startImage && canFrame) frame = st.startImage;
        else if (st.continuity && canFrame && prev) {
          frame = framesRef.current[prev.id];
          if (!frame && prev.jobId) {
            try { frame = await getVideoLastFrame(prev.jobId); framesRef.current[prev.id] = frame; }
            catch { toast("לא הצלחתי לשמור המשכיות, ממשיך בלי פריים קודם"); }
          }
        }
        const job = await createVideo({
          model: model.id,
          prompt: sc.prompt,
          ...(st.duration ? { duration: st.duration } : {}),
          ...(st.aspect ? { aspect_ratio: st.aspect } : {}),
          ...(st.resolution ? { resolution: st.resolution } : {}),
          ...(model.generate_audio ? { generate_audio: st.audio } : {}),
          ...((frame || (isLast && st.endImage && canLast))
            ? { frame_images: [
                ...(frame ? [{ type: "image_url" as const, image_url: { url: frame }, frame_type: "first_frame" as const }] : []),
                ...(isLast && st.endImage && canLast ? [{ type: "image_url" as const, image_url: { url: st.endImage }, frame_type: "last_frame" as const }] : []),
              ] }
            : {}),
        });
        patchScene(sc.id, { status: "generating", jobId: job.id, startedAt: Date.now(), error: undefined, url: undefined, cost: undefined });
      } catch (e) {
        const msg = e instanceof Error ? e.message : "יצירת הסצנה נכשלה";
        patchScene(sc.id, { status: "failed", error: msg });
        patch({ phase: "paused" });
        toast.error(msg);
      } finally {
        startingRef.current = false;
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [st, model]);

  // ---------- Poll running scenes every 6s ----------
  useEffect(() => {
    let stopped = false;
    const tick = async () => {
      for (const sc of stRef.current.scenes.filter((x) => x.status === "generating" && x.jobId)) {
        if (stopped) return;
        try {
          const j = await getVideo(sc.jobId!);
          if (j.status === "completed") {
            const mode = stRef.current.mode;
            patchScene(sc.id, {
              status: mode === "auto" ? "approved" : "review",
              url: j.urls?.[0], expiresAt: j.expires_at, cost: j.usage?.cost ?? undefined,
            });
            if (mode === "step") toast.success("הסצנה מוכנה. בוא נראה אותה 🎬");
            // grab the last frame early so the next scene can start right away
            const cur = stRef.current;
            const idx = cur.scenes.findIndex((x) => x.id === sc.id);
            if (cur.continuity && idx >= 0 && idx < cur.scenes.length - 1 && !framesRef.current[sc.id]) {
              getVideoLastFrame(sc.jobId!).then((f) => { framesRef.current[sc.id] = f; }).catch(() => { /* retried on demand */ });
            }
          } else if (j.status === "failed" || j.status === "cancelled" || j.status === "expired") {
            patchScene(sc.id, { status: "failed", error: j.error || "הסצנה נכשלה" });
            patch({ phase: "paused" });
            toast.error(`הסצנה נכשלה${j.error ? `: ${j.error}` : ""}`);
          }
        } catch { /* try again next tick */ }
      }
    };
    void tick();
    const t = setInterval(() => { void tick(); }, 6000);
    return () => { stopped = true; clearInterval(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---------- Actions ----------
  const start = () => {
    if (!model) return;
    const n = st.scenes.filter((x) => x.status === "idle").length;
    const est = perScene != null ? usd(perScene * (st.mode === "auto" ? n : 1)) : "לא ידועה";
    const msg = st.mode === "auto"
      ? `להפעיל מצב אוטומטי מלא על ${n} סצנות?\nעלות משוערת: ${est}${capNum ? ` (תקרה ${usd(capNum)})` : ""}`
      : `להתחיל? הסוכן יעצור אחרי כל סצנה.\nעלות הסצנה הראשונה: ${est}`;
    if (!window.confirm(msg)) return;
    patch({ phase: "running" });
  };
  const approve = (id: string) => { patchScene(id, { status: "approved" }); patch({ phase: "running" }); };
  const regenerate = (sc: Scene) => {
    if (!window.confirm(`לייצר את הסצנה מחדש?${perScene != null ? `\nעלות משוערת: ${usd(perScene)}` : ""}`)) return;
    setSt((s) => ({
      ...s, phase: "running", extraSpent: s.extraSpent + (sc.cost ?? 0),
      scenes: s.scenes.map((x) => (x.id === sc.id ? { ...x, status: "idle" as const, jobId: undefined, url: undefined, cost: undefined, error: undefined } : x)),
    }));
    delete framesRef.current[sc.id];
  };
  const retry = (id: string) => { patchScene(id, { status: "idle", error: undefined }); patch({ phase: "running" }); };
  const setMode = (mode: "auto" | "step") => {
    patch({ mode });
    // switching to auto while a clip waits for review = approve it and carry on
    if (mode === "auto") {
      const rv = stRef.current.scenes.find((x) => x.status === "review");
      if (rv) approve(rv.id);
    }
  };
  const removeScene = (id: string) => setSt((s) => ({ ...s, scenes: s.scenes.filter((x) => x.id !== id) }));
  const addScene = () => setSt((s) => ({ ...s, scenes: [...s.scenes, { id: uid(), prompt: "", status: "idle" as const }] }));
  const reset = () => {
    if (!window.confirm("להתחיל מחדש? הסצנות וההתקדמות ימחקו (הסרטונים שנוצרו כבר חויבו).")) return;
    framesRef.current = {};
    setSt({ ...EMPTY, modelId: st.modelId, duration: st.duration, aspect: st.aspect, resolution: st.resolution, mode: st.mode, cap: st.cap });
  };

  // ---------- Movie (sequence of approved clips) ----------
  const approvedIds = st.scenes.filter((x) => x.status === "approved" && x.jobId && x.url).map((x) => x.id);
  useEffect(() => {
    setSeqOrder((prev) => {
      const set = new Set(approvedIds);
      const kept = prev.filter((id) => set.has(id));
      return [...kept, ...approvedIds.filter((id) => !kept.includes(id))];
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [approvedIds.join("|")]);
  const seqClips: SeqClip[] = seqOrder.flatMap((id) => {
    const sc = st.scenes.find((x) => x.id === id);
    return sc && sc.jobId && sc.url ? [{ id: sc.jobId, title: sc.prompt, url: sc.url, seconds: st.duration }] : [];
  });
  const moveClip = (i: number, dir: -1 | 1) => setSeqOrder((p) => {
    const j = i + dir;
    if (j < 0 || j >= p.length) return p;
    const n = [...p];
    [n[i], n[j]] = [n[j]!, n[i]!];
    return n;
  });

  const running = st.phase === "running";

  return (
    <>
      <PageHeader title="סיפור לסרט" />
      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-3xl flex-col gap-4 p-4 md:p-6">

          {/* ---------- 1. Story ---------- */}
          <section className="rounded-xl border border-border bg-card p-4">
            <h2 className="flex items-center gap-2 text-lg font-semibold"><Clapperboard className="size-5" /> הסיפור</h2>
            <textarea
              value={st.text}
              onChange={(e) => patch({ text: e.target.value })}
              rows={3}
              placeholder="חתול כתום הלך וקפץ על הפח, מבהלה יצא עכבר מהפח"
              className="mt-3 w-full resize-y rounded-lg border border-input bg-background px-3 py-2 text-base outline-none"
            />

            <div className="mt-3 flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2 text-sm text-muted-foreground">
                מספר סצנות
                <input type="number" min={2} max={12} value={st.count} disabled={started}
                  onChange={(e) => patch({ count: Math.max(2, Math.min(12, Number(e.target.value) || 2)) })}
                  className="h-11 w-20 rounded-lg border border-input bg-background px-3 text-base outline-none disabled:opacity-50" />
              </label>
              <button type="button" onClick={() => { void plan(); }} disabled={planning}
                className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-60">
                {planning ? <Loader2 className="size-4 animate-spin" /> : <Wand2 className="size-4" />}
                {st.scenes.length ? "פרק מחדש" : "פרק לסצנות"}
              </button>
            </div>

            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              {([
                { key: "startImage", title: "תמונת פתיחה (לא חובה)", ok: canFrame, note: "המודל לא תומך בתמונת פתיחה" },
                { key: "endImage", title: "תמונת סיום (לא חובה)", ok: canLast, note: "המודל לא תומך בתמונת סיום" },
              ] as const).map((b) => {
                const val = st[b.key];
                return (
                  <div key={b.key} className="rounded-lg border border-border p-3">
                    <div className="text-sm font-medium">{b.title}</div>
                    {val ? (
                      <div className="mt-2 flex items-center gap-3">
                        <img src={val} alt="" className="h-20 w-32 rounded-lg object-cover" />
                        {!started && (
                          <button type="button" onClick={() => patch({ [b.key]: "" })} className="min-h-11 rounded-lg px-3 text-sm text-muted-foreground hover:bg-accent">הסר</button>
                        )}
                      </div>
                    ) : (
                      <label className={cn("mt-2 flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-border text-sm hover:bg-accent", started && "pointer-events-none opacity-50")}>
                        <ImagePlus className="size-4" /> בחר תמונה
                        <input type="file" accept="image/*" className="hidden" disabled={started}
                          onChange={(e) => {
                            const f = e.target.files?.[0]; e.target.value = "";
                            if (!f) return;
                            if (!f.type.startsWith("image/")) { toast.error("אפשר לצרף רק תמונה"); return; }
                            shrinkImage(f).then((d) => patch({ [b.key]: d })).catch((er) => toast.error(er instanceof Error ? er.message : "קריאת התמונה נכשלה"));
                          }} />
                      </label>
                    )}
                    {val && !b.ok && model && <p className="mt-1 text-xs text-red-700">{b.note}. בחר מודל אחר או שהתמונה תתעלם.</p>}
                  </div>
                );
              })}
            </div>

            <label className="mb-1.5 mt-4 block text-sm text-muted-foreground" htmlFor="story-model">מודל וידאו</label>
            <select id="story-model" value={st.modelId} disabled={started}
              onChange={(e) => { const m = models.find((x) => x.id === e.target.value); if (m) pickModel(m); }}
              className="h-11 w-full rounded-lg border border-input bg-background px-3 text-base outline-none disabled:opacity-50">
              {models.map((m) => {
                const p = videoPricePerSecond(m);
                return <option key={m.id} value={m.id}>{m.name}{p != null ? ` · מ־$${p.toFixed(2)} לשנייה` : ""}</option>;
              })}
            </select>

            <Chips label="אורך סצנה (שניות)" options={model?.supported_durations ?? []} value={st.duration} onChange={(v) => patch({ duration: v })} disabled={started} />
            <Chips label="יחס מסך" options={model?.supported_aspect_ratios ?? []} value={st.aspect} onChange={(v) => patch({ aspect: v })} disabled={started} />
            <Chips label="רזולוציה" options={model?.supported_resolutions ?? []} value={st.resolution} onChange={(v) => patch({ resolution: v })} disabled={started} />

            <div className="mt-3 flex flex-col gap-1">
              {model?.generate_audio && (
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <input type="checkbox" checked={st.audio} disabled={started} onChange={(e) => patch({ audio: e.target.checked })} className="size-4" />
                  עם סאונד
                </label>
              )}
              <label className={cn("flex min-h-11 items-center gap-2 text-sm", !canFrame && "opacity-50")}>
                <input type="checkbox" checked={st.continuity && canFrame} disabled={!canFrame || started} onChange={(e) => patch({ continuity: e.target.checked })} className="size-4" />
                המשכיות: הפריים האחרון של סצנה הופך לפריים הראשון של הבאה
                {!canFrame && <span className="text-xs text-muted-foreground">(המודל לא תומך)</span>}
              </label>
            </div>

            <div className="mt-2 text-sm text-muted-foreground">
              עלות משוערת לסצנה: <bdi dir="ltr" className="font-medium text-foreground">{perScene != null ? usd(perScene) : "—"}</bdi>
              {perScene != null && st.scenes.length > 0 && (
                <> · לכל הסיפור: <bdi dir="ltr" className="font-medium text-foreground">{usd(perScene * st.scenes.length)}</bdi></>
              )}
            </div>
          </section>

          {/* ---------- 2. Mode ---------- */}
          <section className="grid gap-3 sm:grid-cols-2">
            {([
              { id: "auto", title: "אוטומטי מלא", desc: "מייצר את כל הסצנות ברצף ואחר כך אפשר לחבר לסרט אחד." },
              { id: "step", title: "עצירה אחרי כל סצנה", desc: "אתה העורך: צופה, מאשר, או משנה ומייצר מחדש." },
            ] as const).map((m) => (
              <button key={m.id} type="button" onClick={() => setMode(m.id)} aria-pressed={st.mode === m.id}
                className={cn("rounded-xl border bg-card p-4 text-start", st.mode === m.id ? "border-2 border-primary" : "border-border hover:bg-accent")}>
                <div className="font-medium">{m.title}</div>
                <div className="mt-1 text-sm text-muted-foreground">{m.desc}</div>
              </button>
            ))}
            {st.mode === "auto" && (
              <label className="flex items-center gap-2 text-sm text-muted-foreground sm:col-span-2">
                תקרת עלות בדולרים (לא חובה)
                <input type="number" min={0} step="0.5" inputMode="decimal" value={st.cap} placeholder="ללא"
                  onChange={(e) => patch({ cap: e.target.value })}
                  className="h-11 w-28 rounded-lg border border-input bg-background px-3 text-base outline-none" dir="ltr" />
              </label>
            )}
          </section>

          {/* ---------- 3. Scenes ---------- */}
          {st.scenes.length > 0 && (
            <section className="rounded-xl border border-border bg-card p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-semibold">סצנות</h2>
                <span className="text-sm text-muted-foreground">
                  עלות עד כה <bdi dir="ltr" className="font-medium text-foreground">{usd(spent)}</bdi>
                  {perScene != null && left > 0 && <> · נשאר ~<bdi dir="ltr">{usd(perScene * left)}</bdi></>}
                </span>
              </div>

              <div className="mt-3 flex flex-col gap-3">
                {st.scenes.map((sc, i) => (
                  <div key={sc.id} className={cn("rounded-lg border p-3", sc.status === "review" ? "border-2 border-primary" : "border-border", sc.status === "idle" && "border-dashed")}>
                    <div className="flex items-center gap-2">
                      <span className={cn("grid size-6 shrink-0 place-items-center rounded-full text-xs",
                        sc.status === "approved" ? "bg-green-100 text-green-800" : sc.status === "failed" ? "bg-red-100 text-red-800" : "bg-accent")}>
                        {sc.status === "approved" ? <Check className="size-3.5" /> : sc.status === "generating" ? <Loader2 className="size-3.5 animate-spin" /> : i + 1}
                      </span>
                      <span className="flex-1 text-sm font-medium">סצנה {i + 1}</span>
                      <span className={cn("text-xs", sc.status === "review" ? "text-primary" : "text-muted-foreground")}>
                        {STATUS_TXT[sc.status]}{sc.cost != null && <> · <bdi dir="ltr">{usd(sc.cost)}</bdi></>}
                      </span>
                      {sc.status === "idle" && (
                        <button type="button" onClick={() => removeScene(sc.id)} aria-label="מחק סצנה" className="grid size-11 place-items-center rounded-lg text-muted-foreground hover:bg-accent"><Trash2 className="size-4" /></button>
                      )}
                    </div>

                    <textarea
                      value={sc.prompt}
                      onChange={(e) => patchScene(sc.id, { prompt: e.target.value })}
                      disabled={sc.status === "generating" || sc.status === "approved"}
                      rows={2}
                      dir="ltr"
                      className="mt-2 w-full resize-y rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none disabled:opacity-60"
                    />

                    {(sc.status === "review" || sc.status === "approved") && sc.url && (
                      // eslint-disable-next-line jsx-a11y/media-has-caption
                      <video src={sc.url} controls playsInline className="mt-2 max-h-72 w-full rounded-lg bg-black" />
                    )}
                    {sc.status === "failed" && (
                      <div className="mt-2 flex items-start gap-2 text-sm text-red-700"><AlertCircle className="mt-0.5 size-4 shrink-0" /> {sc.error || "הסצנה נכשלה"}</div>
                    )}

                    {sc.status === "review" && (
                      <div className="mt-2 flex flex-wrap gap-2">
                        <button type="button" onClick={() => approve(sc.id)} className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground">
                          <Check className="size-4" /> אשר והמשך
                        </button>
                        <button type="button" onClick={() => regenerate(sc)} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-4 text-sm hover:bg-accent">
                          <RefreshCw className="size-4" /> ייצר מחדש עם הפרומפט
                        </button>
                      </div>
                    )}
                    {sc.status === "failed" && (
                      <button type="button" onClick={() => retry(sc.id)} className="mt-2 inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-4 text-sm hover:bg-accent">
                        <RefreshCw className="size-4" /> נסה שוב
                      </button>
                    )}
                  </div>
                ))}
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-2">
                {!started && (
                  <button type="button" onClick={addScene} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-3 text-sm hover:bg-accent">
                    <Plus className="size-4" /> הוסף סצנה
                  </button>
                )}
                {!allDone && !running && (
                  <button type="button" onClick={start} disabled={!model || st.scenes.some((x) => !x.prompt.trim() && x.status === "idle")}
                    className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-60">
                    <Play className="size-4" /> {started ? "המשך" : "התחל"}
                  </button>
                )}
                {running && (
                  <button type="button" onClick={() => patch({ phase: "paused" })} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-4 text-sm hover:bg-accent">
                    <Pause className="size-4" /> עצור אחרי הסצנה הנוכחית
                  </button>
                )}
                <button type="button" onClick={reset} className="inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm text-muted-foreground hover:bg-accent">
                  התחל מחדש
                </button>
              </div>
              {allDone && <p className="mt-3 text-sm text-green-700">כל הסצנות מוכנות. אפשר לחבר לסרט אחד למטה.</p>}
              <p className="mt-2 text-xs text-muted-foreground">הקישורים לסרטונים פגי תוקף אחרי זמן קצר, אז כדאי לחבר ולהוריד את הסרט מיד.</p>
            </section>
          )}

          {/* ---------- 4. Movie ---------- */}
          {seqClips.length >= 1 && (
            <SequenceBuilder clips={seqClips} onMove={moveClip} onRemove={(jobId) => {
              const sc = st.scenes.find((x) => x.jobId === jobId);
              if (sc) setSeqOrder((p) => p.filter((x) => x !== sc.id));
            }} onClear={() => setSeqOrder([])} />
          )}
        </div>
      </div>
    </>
  );
}
