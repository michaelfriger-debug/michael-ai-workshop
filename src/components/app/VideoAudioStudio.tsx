import { useEffect, useRef, useState } from "react";
import { AudioLines, Download, FileUp, RotateCcw, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { DEFAULT_AUDIO_SETTINGS, sampleBeatCuts, validateAudioDemo, validateAudioFile, type AudioSettings, type AudioTool } from "@/lib/videoAudio";
import { audioDemo, audioMoods, audioTools } from "@/mocks/videoAudio";
import { LipSyncStudio } from "@/components/app/LipSyncStudio";

function SourcePicker({ label, kind, videoOnly = false, onChange }: {
  label: string; kind: "visual" | "audio"; videoOnly?: boolean; onChange: (file: File | null) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!file) { setUrl(""); return; }
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);
  const select = (next: File | null) => { setFile(next); onChange(next); };
  return <div className="min-w-0 space-y-2">
    <span className="block text-sm font-medium">{label}</span>
    <input hidden ref={input} type="file" aria-label={label} accept={kind === "audio" ? "audio/*" : videoOnly ? "video/*" : "image/*,video/*"} onChange={(event) => {
      const next = event.target.files?.[0];
      event.target.value = "";
      if (!next) return;
      const error = validateAudioFile(next, kind, videoOnly);
      if (error) { toast.error(error); return; }
      select(next);
    }} />
    {file ? <>
      <div className="flex min-w-0 items-center gap-2">
        <span className="min-w-0 flex-1 break-all text-sm">{file.name}</span>
        <Button variant="ghost" size="icon" className="size-11 shrink-0" aria-label={`הסר ${label}`} title={`הסר ${label}`} onClick={() => select(null)}><X /></Button>
      </div>
      {url && (kind === "audio" ? <audio src={url} controls className="w-full" aria-label={`האזנה למקור: ${label}`} /> : file.type.startsWith("image/") ? <img src={url} alt="תמונת המקור" className="max-h-48 w-full object-contain" /> : <video src={url} controls playsInline className="max-h-48 w-full" aria-label="סרטון המקור" />)}
    </> : <Button variant="outline" className="min-h-11 w-full" onClick={() => input.current?.click()}><FileUp />בחר קובץ</Button>}
  </div>;
}

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (value: boolean) => void }) {
  return <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-primary" checked={checked} onChange={(event) => onChange(event.target.checked)} />{label}</label>;
}

export function VideoAudioStudio() {
  const [tool, setTool] = useState<AudioTool>("lip");
  const [settings, setSettings] = useState<AudioSettings>({ ...DEFAULT_AUDIO_SETTINGS });
  const [visual, setVisual] = useState<File | null>(null);
  const [audio, setAudio] = useState<File | null>(null);
  const [revision, setRevision] = useState(0);
  const [prepared, setPrepared] = useState<string | null>(null);
  const patch = (value: Partial<AudioSettings>) => { setSettings((current) => ({ ...current, ...value })); setPrepared(null); };
  const resetSources = () => { setVisual(null); setAudio(null); setPrepared(null); setRevision((current) => current + 1); };
  const changeTool = (next: AudioTool) => { setTool(next); resetSources(); };
  const prepare = () => {
    const error = validateAudioDemo(tool, settings, { visual: !!visual, audio: !!audio });
    if (error) { toast.error(error); return; }
    // A preparation document, NOT an API payload or a processing result.
    setPrepared(JSON.stringify({
      kind: "video-audio-preparation", processingConnected: false, tool,
      sourceNames: { visual: visual?.name ?? null, audio: audio?.name ?? null },
      settings: tool === "clone" ? { script: settings.script.trim(), consent: settings.consent }
        : tool === "music" ? { mood: settings.mood, duration: settings.duration, instrumental: settings.instrumental }
        : tool === "beat" ? { cutEvery: settings.cutEvery }
        : tool === "sfx" ? { volume: settings.sfxVolume }
        : tool === "denoise" ? { noise: settings.noise, echo: settings.echo, isolate: settings.isolate }
        : { audioSource: "uploaded" },
    }, null, 2));
  };
  const download = () => {
    if (!prepared) return;
    const url = URL.createObjectURL(new Blob([prepared], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url; link.download = `video-audio-${tool}-preparation.json`; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const needsVisual = tool === "lip" || tool === "beat" || tool === "sfx";
  const needsAudio = tool === "lip" || tool === "clone" || tool === "beat" || tool === "denoise";
  return <section className="mx-auto max-w-6xl px-4 pt-4 md:px-6" dir="rtl" aria-label="כלי קול וסאונד">
    <details open className="border-y border-border py-3">
      <summary className="min-h-11 cursor-pointer text-base font-semibold"><AudioLines className="me-2 inline size-5" />קול, שפתיים וסאונד <span className="text-xs font-normal text-muted-foreground">· ממתין לחיבור VPS</span></summary>
      <p role="status" className="mb-4 text-sm text-muted-foreground">עיבוד אמיתי טרם חובר. הקבצים נשארים זמנית בדפדפן; לא יישלחו ולא יעובדו.</p>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-3 lg:grid-cols-6" role="tablist" aria-label="כלי סאונד">
        {audioTools.map((option, index) => <Button key={option.id} id={`audio-tab-${option.id}`} role="tab" aria-selected={tool === option.id} aria-controls="audio-tool-panel" tabIndex={tool === option.id ? 0 : -1} variant="outline" className={cn("min-h-11 whitespace-normal px-2", tool === option.id && "border-primary bg-accent")} onClick={() => changeTool(option.id)} onKeyDown={(event) => {
          if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
          event.preventDefault();
          const nextIndex = event.key === "Home" ? 0 : event.key === "End" ? audioTools.length - 1 : (index + (event.key === "ArrowLeft" ? 1 : -1) + audioTools.length) % audioTools.length;
          const next = audioTools[nextIndex];
          if (next) { changeTool(next.id); document.getElementById(`audio-tab-${next.id}`)?.focus(); }
        }}>{option.label}</Button>)}
      </div>
      <div id="audio-tool-panel" role="tabpanel" aria-labelledby={`audio-tab-${tool}`} className="min-w-0 space-y-4 py-5">
        <div key={`${tool}-${revision}`} className="grid min-w-0 gap-4 md:grid-cols-2">
          {needsVisual && <SourcePicker kind="visual" label={tool === "lip" ? "תמונה או סרטון מקור" : "סרטון מקור"} videoOnly={tool !== "lip"} onChange={(file) => { setVisual(file); setPrepared(null); }} />}
          {needsAudio && <SourcePicker kind="audio" label={tool === "clone" ? "דוגמת קול" : tool === "beat" ? "מוזיקה לעריכה" : "הקלטת שמע"} onChange={(file) => { setAudio(file); setPrepared(null); }} />}
        </div>
        {tool === "lip" && <LipSyncStudio visual={visual} audio={audio} />}
        {tool === "clone" && <>
          <label className="block text-sm" htmlFor="audio-script">טקסט לקריינות</label>
          <textarea id="audio-script" rows={3} value={settings.script} onChange={(event) => patch({ script: event.target.value })} className="w-full resize-y rounded-md border border-input bg-background p-3 text-base" />
          <Check label="זה הקול שלי או שיש לי רשות מפורשת מבעל הקול" checked={settings.consent} onChange={(consent) => patch({ consent })} />
        </>}
        {tool === "music" && <>
          <fieldset><legend className="mb-2 text-sm">אווירה</legend><div className="flex flex-wrap gap-2">{audioMoods.map((mood) => <Button key={mood.id} variant="outline" aria-pressed={settings.mood === mood.id} className={cn("min-h-11", settings.mood === mood.id && "border-primary bg-accent")} onClick={() => patch({ mood: mood.id })}>{mood.label}</Button>)}</div></fieldset>
          <label className="flex min-h-11 flex-wrap items-center gap-3 text-sm">משך בשניות<input aria-label="משך המוזיקה בשניות" type="number" min={3} max={180} value={settings.duration} onChange={(event) => patch({ duration: Number(event.target.value) })} className="min-h-11 w-24 rounded-md border border-input bg-background px-3 text-base" /></label>
          <Check label="ללא שירה" checked={settings.instrumental} onChange={(instrumental) => patch({ instrumental })} />
          <p className="text-xs text-muted-foreground">זכויות השימוש במוזיקה ייקבעו לפי ספק ההפקה; אין כאן הבטחה למוזיקה ללא זכויות יוצרים.</p>
        </>}
        {tool === "beat" && <>
          <label className="flex min-h-11 flex-wrap items-center gap-3 text-sm">מעבר סצנה בכל<select aria-label="מספר ביטים בין מעברים" value={settings.cutEvery} onChange={(event) => patch({ cutEvery: Number(event.target.value) })} className="min-h-11 rounded-md border border-input bg-background px-3 text-base">{[1, 2, 4, 8].map((value) => <option key={value} value={value}>{value} ביטים</option>)}</select></label>
          <details><summary className="min-h-11 cursor-pointer text-sm">דוגמה לתזמון מעברים</summary><p className="text-xs text-muted-foreground">{audioDemo.label}</p><div className="mt-2 flex flex-wrap gap-3 text-sm">{sampleBeatCuts(audioDemo.beats, settings.cutEvery, 8).map((time) => <span key={time}>{time.toFixed(1)} שנ׳</span>)}</div></details>
        </>}
        {tool === "sfx" && <>
          <label className="flex min-h-11 flex-wrap items-center gap-3 text-sm">עוצמת אפקטים: {settings.sfxVolume}%<input aria-label="עוצמת אפקטים" type="range" min={0} max={100} step={5} value={settings.sfxVolume} onChange={(event) => patch({ sfxVolume: Number(event.target.value) })} className="min-h-11 max-w-full accent-primary" /></label>
          <details><summary className="min-h-11 cursor-pointer text-sm">דוגמה לתכנית אפקטים</summary><p className="text-xs text-muted-foreground">{audioDemo.label}</p><ul className="mt-2 space-y-2 text-sm">{audioDemo.effects.map((effect) => <li key={effect.time}>{effect.time} שנ׳ · {effect.label}</li>)}</ul></details>
        </>}
        {tool === "denoise" && <div className="flex flex-wrap gap-x-6"><Check label="הסרת רעשי רקע" checked={settings.noise} onChange={(noise) => patch({ noise })} /><Check label="הפחתת הד" checked={settings.echo} onChange={(echo) => patch({ echo })} /><Check label="בידוד קול הדובר" checked={settings.isolate} onChange={(isolate) => patch({ isolate })} /></div>}
        {(needsVisual || needsAudio) && <p className="text-xs text-muted-foreground">קובץ מקור עד 25MB להכנת ההגדרות. התצוגה וההאזנה הן למקור בלבד.</p>}
        <div className="flex flex-wrap gap-2">
          <Button className="min-h-11" variant="outline" onClick={prepare}>הכן הגדרות</Button>
          {tool !== "lip" && <Button className="min-h-11" disabled>הפעל ב־VPS · טרם חובר</Button>}
          <Button variant="ghost" className="min-h-11" onClick={() => { setSettings({ ...DEFAULT_AUDIO_SETTINGS }); resetSources(); }}><RotateCcw />אפס</Button>
        </div>
        {prepared && <div role="status" className="space-y-2 border-t border-border pt-3"><p className="text-sm">ההגדרות מוכנות בלבד — לא נוצר פלט מעובד.</p><Button variant="outline" className="min-h-11" onClick={download}><Download />הורד הגדרות</Button></div>}
      </div>
    </details>
  </section>;
}
