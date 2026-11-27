import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Loader2, Mic, Pause, Play, SkipBack, SkipForward, Square } from "lucide-react";
import { PageHeader } from "@/components/app/PageHeader";
import { CopyButton } from "@/components/app/ChatView";
import { generatePodcastScript, getModels } from "@/lib/api";
import { DYNAMICS, type PodcastDynamic, estimateMinutes, parseScript, podcastPrompt, sourcePodcastPrompt, type PodcastLength, type PodcastLine } from "@/lib/podcast";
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
  const tok = useRef(0);
  const lineRefs = useRef<(HTMLDivElement | null)[]>([]);

  useEffect(() => () => { tok.current++; window.speechSynthesis?.cancel(); }, []);
  useEffect(() => { lineRefs.current[idx]?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, [idx]);

  const stop = () => { tok.current++; window.speechSynthesis?.cancel(); setPlaying(false); };

  const playFrom = (i: number, r = rate) => {
    if (!("speechSynthesis" in window)) { setError("הדפדפן לא תומך בהקראה"); return; }
    tok.current++; window.speechSynthesis.cancel();
    const my = tok.current;
    const he = window.speechSynthesis.getVoices().filter((v) => /^he/i.test(v.lang));
    setPlaying(true);
    const say = (k: number) => {
      if (my !== tok.current) return;
      const l = lines[k];
      if (!l) { setPlaying(false); setIdx(0); return; }
      setIdx(k);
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
    } catch (e) {
      setError(e instanceof Error ? e.message : "היצירה נכשלה");
    } finally { setBusy(false); }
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
            <div className="flex items-center justify-between gap-2">
              {[0, 1].map((h) => (
                <div key={h} className={cn("flex flex-1 items-center gap-2 rounded-lg border p-2 transition", playing && lines[idx]?.host === h ? "border-primary bg-primary/10" : "border-border")}>
                  <span className={cn("grid size-9 place-items-center rounded-full bg-muted font-bold", playing && lines[idx]?.host === h && "animate-pulse bg-primary text-primary-foreground")}>{hosts[h]?.[0]}</span>
                  <span className="truncate text-sm">{hosts[h]}</span>
                </div>
              ))}
            </div>
            <div className="flex items-center justify-center gap-2">
              <button aria-label="אחורה" onClick={() => jump(-1)} className="grid size-11 place-items-center rounded-full border border-border"><SkipForward className="size-4" /></button>
              <button aria-label={playing ? "השהה" : "נגן"} onClick={() => (playing ? stop() : playFrom(idx))} className="grid size-14 place-items-center rounded-full bg-primary text-primary-foreground">{playing ? <Pause className="size-6" /> : <Play className="size-6" />}</button>
              <button aria-label="קדימה" onClick={() => jump(1)} className="grid size-11 place-items-center rounded-full border border-border"><SkipBack className="size-4" /></button>
              <button aria-label="עצור" onClick={() => { stop(); setIdx(0); }} className="grid size-11 place-items-center rounded-full border border-border"><Square className="size-4" /></button>
              <button onClick={() => { const r = RATES[(RATES.indexOf(rate) + 1) % RATES.length]!; setRate(r); if (playing) playFrom(idx, r); }} className="min-h-11 rounded-full border border-border px-3 text-sm">{rate}x</button>
            </div>
            <div className="flex justify-end"><CopyButton text={lines.map((l) => `${hosts[l.host]}: ${l.text}`).join("\n")} /></div>
            <p className="text-center text-xs text-muted-foreground">שורה {idx + 1} מתוך {lines.length} · כ־{estimateMinutes(lines)} דק׳</p>
            <div className="max-h-[50vh] space-y-2 overflow-y-auto">
              {lines.map((l, i) => (
                <div key={i} ref={(el) => { lineRefs.current[i] = el; }} onClick={() => { setIdx(i); if (playing) playFrom(i); }}
                  className={cn("cursor-pointer rounded-lg p-2 text-sm transition", i === idx ? "bg-primary/10 ring-1 ring-primary" : "hover:bg-muted")}>
                  <b className={l.host === 0 ? "text-primary" : "text-accent-foreground"}>{hosts[l.host]}:</b> {l.text}
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
