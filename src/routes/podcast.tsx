import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Download, Hand, Loader2, Mic, Pause, Play, Share2, SkipBack, SkipForward, Square, Trash2 } from "lucide-react";
import { episodeFileName, episodeText, loadEpisodes, saveEpisodes, upsertEpisode, type SavedEpisode } from "@/lib/podcastLibrary";
import { PageHeader } from "@/components/app/PageHeader";
import { CopyButton } from "@/components/app/ChatView";
import { generatePodcastScript, getModels } from "@/lib/api";
import { DYNAMICS, type PodcastDynamic, estimateMinutes, interruptionPrompt, parseScript, podcastPrompt, sourcePodcastPrompt, type PodcastLength, type PodcastLine } from "@/lib/podcast";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/podcast")({
  head: () => ({
    meta: [
      { title: "פודקאסט · Michael AI" },
      { name: "description", content: "יצירת פודקאסט דו־קולי בעברית על כל נושא, עם נגן ותמלול חי." },
      { property: "og:title", content: "פודקאסט · Michael AI" },
      { property: "og:description", content: "פודקאסט דו־קולי בעברית עם נגן ותמלול חי." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: PodcastPage,
});

const TONES = ["קליל ומלא הומור", "רציני ומעמיק", "חדשותי וענייני"];
const LENGTHS: { id: PodcastLength; label: string }[] = [
  { id: "short", label: "קצר (3–5 דק׳)" }, { id: "medium", label: "בינוני (10–15 דק׳)" }, { id: "long", label: "מקיף (20+ דק׳)" },
];
const RATES = [1, 1.25, 1.5];

function PodcastPage() {
  const [topic, setTopic] = useState("");
  const [mode, setMode] = useState<"topic" | "source">("topic");
  const [hosts, setHosts] = useState<[string, string]>(["דניאל", "נועה"]);
  const [tone, setTone] = useState(TONES[0]!);
  const [dynamic, setDynamic] = useState<PodcastDynamic>("classic");
  const [length, setLength] = useState<PodcastLength>("short");
  const [lines, setLines] = useState<PodcastLine[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [idx, setIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState(1);
  const [interrupt, setInterrupt] = useState<null | { text: string; listening: boolean; busy: boolean }>(null);
  const recRef = useRef<{ stop: () => void } | null>(null);
  const silence = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tok = useRef(0);
  const lineRefs = useRef<(HTMLDivElement | null)[]>([]);
  const [library, setLibrary] = useState<SavedEpisode[]>([]);
  const [epId, setEpId] = useState<string | null>(null);
  const [epTitle, setEpTitle] = useState("");
  const [epAt, setEpAt] = useState(0);
  const [view, setView] = useState<"text" | "studio">("text");
  const [angle, setAngle] = useState<"split" | "auto" | "wide">("auto");
  useEffect(() => { setLibrary(loadEpisodes()); }, []);

  const persist = (next: PodcastLine[], id: string, title: string, at: number) => {
    const ep: SavedEpisode = { id, title, createdAt: at, hosts, dynamic, tone, minutes: estimateMinutes(next), lines: next };
    setLibrary((prev) => { const l = upsertEpisode(prev, ep); saveEpisodes(l); return l; });
  };
  const openEpisode = (e: SavedEpisode) => {
    stop(); setLines(e.lines); setHosts(e.hosts); setDynamic(e.dynamic); setTone(e.tone); setIdx(0);
    setEpId(e.id); setEpTitle(e.title); setEpAt(e.createdAt); setError("");
  };
  const removeEpisode = (id: string) => {
    setLibrary((prev) => { const l = prev.filter((e) => e.id !== id); saveEpisodes(l); return l; });
    if (id === epId) { stop(); setLines([]); setEpId(null); }
  };
  const currentText = () => episodeText({ title: epTitle || "פרק", createdAt: epAt || Date.now(), hosts, minutes: estimateMinutes(lines), lines }, DYNAMICS.find((d) => d.id === dynamic)?.label);
  const downloadScript = () => {
    const blob = new Blob([currentText()], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob); const a = document.createElement("a");
    a.href = url; a.download = episodeFileName(epTitle); document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  };
  const canShare = typeof navigator !== "undefined" && "share" in navigator;
  const shareScript = async () => { try { await navigator.share({ title: epTitle, text: currentText() }); } catch { /* cancelled */ } };

  useEffect(() => () => { tok.current++; window.speechSynthesis?.cancel(); recRef.current?.stop(); if (silence.current) clearTimeout(silence.current); }, []);
  useEffect(() => { lineRefs.current[idx]?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, [idx]);

  const stop = () => { tok.current++; window.speechSynthesis?.cancel(); setPlaying(false); };

  const playFrom = (i: number, r = rate, list = lines) => {
    if (!("speechSynthesis" in window)) { setError("הדפדפן לא תומך בהקראה"); return; }
    tok.current++; window.speechSynthesis.cancel();
    const my = tok.current;
    const he = window.speechSynthesis.getVoices().filter((v) => /^he/i.test(v.lang));
    setPlaying(true);
    const say = (k: number) => {
      if (my !== tok.current) return;
      const l = list[k];
      if (!l) { setPlaying(false); setIdx(0); return; }
      setIdx(k);
      if (l.user) { say(k + 1); return; }
      const u = new SpeechSynthesisUtterance(l.text);
      u.lang = "he-IL";
      const v = he[l.host % Math.max(he.length, 1)];
      if (v) u.voice = v;
      u.pitch = l.host === 0 ? 0.85 : 1.25; // distinct voices even with one Hebrew voice
      u.rate = r;
      u.onend = () => say(k + 1);
      u.onerror = () => { if (my === tok.current) setPlaying(false); };
      window.speechSynthesis.speak(u);
    };
    say(i);
  };

  const generate = async () => {
    if (!topic.trim() || busy) return;
    stop(); setBusy(true); setError(""); setLines([]); setIdx(0);
    try {
      const { models, defaultModel } = await getModels();
      const model = defaultModel ?? models[0]?.id ?? "";
      const raw = await generatePodcastScript(mode === "source" ? sourcePodcastPrompt(topic, hosts, tone, length, dynamic) : podcastPrompt(topic, hosts, tone, length, dynamic), model, mode === "source" ? topic.trim().slice(0, 60) : topic, hosts, (t) => setLines(parseScript(t, hosts)));
      const parsed = parseScript(raw, hosts);
      if (!parsed.length) throw new Error("לא התקבל תסריט תקין. נסה שוב.");
      setLines(parsed);
      const id = `${Date.now()}`; const title = topic.trim().replace(/\s+/g, " ").slice(0, 60); const at = Date.now();
      setEpId(id); setEpTitle(title); setEpAt(at); persist(parsed, id, title, at);
    } catch (e) {
      setError(e instanceof Error ? e.message : "היצירה נכשלה");
    } finally { setBusy(false); }
  };

  const stopListening = () => { if (silence.current) clearTimeout(silence.current); silence.current = null; const r = recRef.current; recRef.current = null; r?.stop(); };

  const submitInterrupt = async (text: string) => {
    stopListening();
    if (!text.trim()) { setInterrupt(null); return; }
    setInterrupt({ text, listening: false, busy: true });
    const at = Math.min(idx + 1, lines.length);
    const before = [...lines.slice(0, at), { host: 0 as const, text: text.trim(), user: true }];
    try {
      const { models, defaultModel } = await getModels();
      const raw = await generatePodcastScript(interruptionPrompt(before, text, hosts, tone, dynamic), defaultModel ?? models[0]?.id ?? "", "התפרצות", hosts, () => {});
      const reply = parseScript(raw, hosts);
      if (!reply.length) throw new Error("המנחים לא הצליחו להגיב. נסה שוב.");
      const next = [...before, ...reply, ...lines.slice(at)];
      setLines(next); setInterrupt(null);
      if (epId) persist(next, epId, epTitle, epAt);
      playFrom(at, rate, next);
    } catch (e) {
      setInterrupt({ text, listening: false, busy: false });
      setError(e instanceof Error ? e.message : "התגובה נכשלה");
    }
  };

  const startInterrupt = () => {
    stop(); setError("");
    const W = window as unknown as { SpeechRecognition?: new () => any; webkitSpeechRecognition?: new () => any };
    const SR = W.SpeechRecognition ?? W.webkitSpeechRecognition;
    if (!SR) { setInterrupt({ text: "", listening: false, busy: false }); return; }
    const rec = new SR();
    rec.lang = "he-IL"; rec.continuous = true; rec.interimResults = true;
    let text = "";
    rec.onresult = (ev: any) => {
      text = Array.from(ev.results as ArrayLike<any>).map((r: any) => r[0]?.transcript ?? "").join(" ").trim();
      setInterrupt({ text, listening: true, busy: false });
      if (silence.current) clearTimeout(silence.current);
      silence.current = setTimeout(() => { if (recRef.current === rec) void submitInterrupt(text); }, 1500);
    };
    rec.onerror = () => { if (recRef.current === rec) { recRef.current = null; setInterrupt((p) => p && { ...p, listening: false }); } };
    rec.onend = () => { if (recRef.current === rec) { recRef.current = null; setInterrupt((p) => p && { ...p, listening: false }); } };
    recRef.current = rec;
    setInterrupt({ text: "", listening: true, busy: false });
    try { rec.start(); } catch { recRef.current = null; setInterrupt({ text: "", listening: false, busy: false }); }
  };

  const jump = (d: number) => { const n = Math.min(Math.max(idx + d, 0), Math.max(lines.length - 1, 0)); setIdx(n); if (playing) playFrom(n); };
  const field = "min-h-11 w-full rounded-lg border border-border bg-background px-3 text-sm";
  const chip = (on: boolean) => cn("min-h-11 rounded-lg border px-3 text-sm", on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background");

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto">
      <PageHeader title="פודקאסט" />
      <div className="mx-auto w-full max-w-3xl space-y-5 p-4">
        <section className="space-y-3 rounded-xl border border-border bg-card p-4">
          <div className="flex gap-2">
            <button onClick={() => setMode("topic")} className={chip(mode === "topic")}>נושא</button>
            <button onClick={() => setMode("source")} className={chip(mode === "source")}>כתבה / מסמך</button>
          </div>
          <label className="block text-sm font-medium">{mode === "source" ? "הדבק את הכתבה או הטקסט המלא" : "נושא הפרק"}</label>
          <textarea value={topic} onChange={(e) => setTopic(e.target.value)} rows={mode === "source" ? 10 : 3} placeholder={mode === "source" ? "הדבק כאן כתבה, מאמר או סיכום – והמנחים יפרקו אותו לעומק" : "למשל: מה קרה השבוע במניות הטכנולוגיה"} className={cn(field, "py-2")} />
          {mode === "source" && <p className="text-xs text-muted-foreground">{topic.length.toLocaleString()} תווים</p>}
          <label className="block text-sm font-medium">דינמיקת מנחים</label>
          <div className="flex flex-wrap gap-2">{DYNAMICS.map((d) => <button key={d.id} onClick={() => setDynamic(d.id)} className={chip(dynamic === d.id)}>{d.label}</button>)}</div>
          <div className="grid grid-cols-2 gap-3">
            {[0, 1].map((h) => (
              <div key={h}>
                <label className="mb-1 block text-xs text-muted-foreground">מנחה {h + 1} · {DYNAMICS.find((d) => d.id === dynamic)!.roles[h]}</label>
                <input value={hosts[h]} onChange={(e) => { const n = [...hosts] as [string, string]; n[h] = e.target.value; setHosts(n); }} className={field} />
              </div>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">{TONES.map((t) => <button key={t} onClick={() => setTone(t)} className={chip(tone === t)}>{t}</button>)}</div>
          <div className="flex flex-wrap gap-2">{LENGTHS.map((l) => <button key={l.id} onClick={() => setLength(l.id)} className={chip(length === l.id)}>{l.label}</button>)}</div>
          <button onClick={generate} disabled={busy || !topic.trim()} className="flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 font-medium text-primary-foreground disabled:opacity-50">
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Mic className="size-4" />} {busy ? "כותב את הפרק..." : "צור פרק"}
          </button>
          {error && <div className="flex items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"><span>{error}</span><button onClick={generate} className="min-h-11 rounded-md px-3 underline">נסה שוב</button></div>}
        </section>

        {lines.length > 0 && (
          <section className="space-y-3 rounded-xl border border-border bg-card p-4">
            <div className="flex justify-center">
              <div className="flex rounded-lg border border-border bg-background p-1">
                <button onClick={() => setView("text")} className={cn("min-h-9 rounded-md px-3 text-xs font-semibold", view === "text" ? "bg-primary text-primary-foreground" : "text-muted-foreground")}>תסריט טקסט</button>
                <button onClick={() => setView("studio")} className={cn("min-h-9 rounded-md px-3 text-xs font-semibold", view === "studio" ? "bg-primary text-primary-foreground" : "text-muted-foreground")}>אולפן וידאו</button>
              </div>
            </div>
            {view === "text" ? (
              <div className="flex items-center justify-between gap-2">
                {[0, 1].map((h) => (
                  <div key={h} className={cn("flex flex-1 items-center gap-2 rounded-lg border p-2 transition", playing && lines[idx]?.host === h ? "border-primary bg-primary/10" : "border-border")}>
                    <span className={cn("grid size-9 place-items-center rounded-full bg-muted font-bold", playing && lines[idx]?.host === h && "animate-pulse bg-primary text-primary-foreground")}>{hosts[h]?.[0]}</span>
                    <span className="truncate text-sm">{hosts[h]}</span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-2">
                  {([["split", "מסך מפוצל"], ["auto", "במאי אוטומטי"], ["wide", "מבט רחב"]] as const).map(([id, label]) => (
                    <button key={id} onClick={() => setAngle(id)} className={cn("min-h-9 rounded-full border px-3 text-xs font-semibold", angle === id ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground")}>{label}</button>
                  ))}
                </div>
                <div className="relative flex min-h-[220px] items-center justify-center gap-10 overflow-hidden rounded-xl bg-gradient-to-b from-neutral-800 to-neutral-950 p-7">
                  {[0, 1].map((h) => {
                    const active = playing && lines[idx]?.host === h;
                    const scaled = angle !== "split" && active;
                    const dimmed = angle === "auto" && playing && !active;
                    return (
                      <div key={h} className="flex flex-col items-center gap-2 transition-transform" style={{ transform: scaled ? "scale(1.1)" : dimmed ? "scale(0.9)" : "scale(1)" }}>
                        <div className={cn("grid size-20 place-items-center rounded-full text-2xl font-bold text-white", h === 0 ? "bg-primary" : "bg-accent", active && "ring-4 ring-primary/40")}>{hosts[h]?.[0]}</div>
                        <span className="flex items-center gap-1.5 text-sm font-medium text-neutral-50">
                          {hosts[h]}
                          {active && (
                            <span className="flex h-2.5 items-end gap-0.5">
                              <span className="h-1.5 w-0.5 animate-pulse rounded-sm bg-primary" />
                              <span className="h-2.5 w-0.5 animate-pulse rounded-sm bg-primary" style={{ animationDelay: "120ms" }} />
                              <span className="h-1 w-0.5 animate-pulse rounded-sm bg-primary" style={{ animationDelay: "240ms" }} />
                            </span>
                          )}
                        </span>
                      </div>
                    );
                  })}
                  {lines[idx] && !lines[idx]?.user && (
                    <div className="absolute inset-x-3 bottom-3 flex items-baseline gap-2 rounded-lg bg-black/55 px-3 py-2">
                      <span className="shrink-0 text-xs font-bold text-primary">{hosts[lines[idx]!.host]}:</span>
                      <span className="truncate text-xs text-neutral-50">{lines[idx]!.text}</span>
                    </div>
                  )}
                </div>
              </div>
            )}
            <div className="flex items-center justify-center gap-2">
              <button aria-label="אחורה" onClick={() => jump(-1)} className="grid size-11 place-items-center rounded-full border border-border"><SkipForward className="size-4" /></button>
              <button aria-label={playing ? "השהה" : "נגן"} onClick={() => (playing ? stop() : playFrom(idx))} className="grid size-14 place-items-center rounded-full bg-primary text-primary-foreground">{playing ? <Pause className="size-6" /> : <Play className="size-6" />}</button>
              <button aria-label="קדימה" onClick={() => jump(1)} className="grid size-11 place-items-center rounded-full border border-border"><SkipBack className="size-4" /></button>
              <button aria-label="עצור" onClick={() => { stop(); setIdx(0); }} className="grid size-11 place-items-center rounded-full border border-border"><Square className="size-4" /></button>
              <button onClick={() => { const r = RATES[(RATES.indexOf(rate) + 1) % RATES.length]!; setRate(r); if (playing) playFrom(idx, r); }} className="min-h-11 rounded-full border border-border px-3 text-sm">{rate}x</button>
            </div>
            {!interrupt ? (
              <button onClick={startInterrupt} className="flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border border-primary bg-primary/10 px-4 font-medium text-primary"><Hand className="size-4" /> התפרץ לשיחה</button>
            ) : (
              <div className="space-y-2 rounded-lg border border-primary/40 bg-primary/5 p-3">
                <p className="flex items-center gap-2 text-sm font-medium">
                  {interrupt.busy ? <><Loader2 className="size-4 animate-spin" /> המנחים מגיבים לך...</> : interrupt.listening ? <><Mic className="size-4 animate-pulse text-primary" /> מקשיב... דבר חופשי</> : "כתוב או אמור מה אתה רוצה להגיד"}
                </p>
                <textarea value={interrupt.text} disabled={interrupt.busy} rows={2} onChange={(e) => { stopListening(); setInterrupt({ text: e.target.value, listening: false, busy: false }); }} className={cn(field, "py-2")} placeholder="ההערה שלך למנחים" />
                <div className="flex gap-2">
                  <button disabled={interrupt.busy || !interrupt.text.trim()} onClick={() => void submitInterrupt(interrupt.text)} className="min-h-11 flex-1 rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground disabled:opacity-50">הגב עכשיו</button>
                  <button disabled={interrupt.busy} onClick={() => { stopListening(); setInterrupt(null); }} className="min-h-11 rounded-lg border border-border px-3 text-sm disabled:opacity-50">ביטול</button>
                </div>
              </div>
            )}
            <div className="flex flex-wrap items-center justify-end gap-2">
              <CopyButton text={lines.map((l) => `${l.user ? "מיכאל" : hosts[l.host]}: ${l.text}`).join("\n")} />
              <button onClick={downloadScript} className="flex min-h-11 items-center gap-1 rounded-lg border border-border px-3 text-sm"><Download className="size-4" /> הורד קובץ</button>
              {canShare && <button onClick={() => void shareScript()} className="flex min-h-11 items-center gap-1 rounded-lg border border-border px-3 text-sm"><Share2 className="size-4" /> שתף</button>}
            </div>
            <p className="text-center text-xs text-muted-foreground">שורה {idx + 1} מתוך {lines.length} · כ־{estimateMinutes(lines)} דק׳</p>
            <div className="max-h-[50vh] space-y-2 overflow-y-auto">
              {lines.map((l, i) => (
                <div key={i} ref={(el) => { lineRefs.current[i] = el; }} onClick={() => { setIdx(i); if (playing) playFrom(i); }}
                  className={cn("cursor-pointer rounded-lg p-2 text-sm transition", i === idx ? "bg-primary/10 ring-1 ring-primary" : "hover:bg-muted")}>
                  <b className={l.user ? "text-muted-foreground" : l.host === 0 ? "text-primary" : "text-accent-foreground"}>{l.user ? "מיכאל (אתה)" : hosts[l.host]}:</b> {l.text}
                </div>
              ))}
            </div>
          </section>
        )}

        {library.length > 0 && (
          <section className="space-y-2 rounded-xl border border-border bg-card p-4">
            <h2 className="font-semibold">הפרקים שלי</h2>
            {library.map((e) => (
              <div key={e.id} className={cn("flex items-center gap-2 rounded-lg border p-2", e.id === epId ? "border-primary bg-primary/5" : "border-border")}>
                <button onClick={() => openEpisode(e)} className="min-h-11 min-w-0 flex-1 text-start">
                  <span className="block truncate text-sm font-medium">{e.title || "פרק"}</span>
                  <span className="block text-xs text-muted-foreground">{new Date(e.createdAt).toLocaleDateString("he-IL")} · {e.hosts.join(" ו")} · כ־{e.minutes} דק׳</span>
                </button>
                <button aria-label="מחק פרק" onClick={() => removeEpisode(e.id)} className="grid size-11 shrink-0 place-items-center rounded-lg text-muted-foreground hover:text-destructive"><Trash2 className="size-4" /></button>
              </div>
            ))}
          </section>
        )}
      </div>
    </div>
  );
}
