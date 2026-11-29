import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { getVideoModels, isMockMode, type VideoModel } from "@/lib/api";
import { audioReferenceModels, DEFAULT_LIP_SYNC, lipSyncEstimate, selectedAudioRange } from "@/lib/lipSync";
import { lipSyncCatalogDemo } from "@/mocks/lipSync";

export function LipSyncStudio({ visual, audio }: { visual: File | null; audio: File | null }) {
  const [models, setModels] = useState<VideoModel[]>([]);
  const [modelId, setModelId] = useState<string>(DEFAULT_LIP_SYNC.model);
  const [resolution, setResolution] = useState<string>(DEFAULT_LIP_SYNC.resolution);
  const [start, setStart] = useState<number>(DEFAULT_LIP_SYNC.start);
  const [duration, setDuration] = useState<number>(DEFAULT_LIP_SYNC.duration);
  const [full, setFull] = useState(false);
  const [total, setTotal] = useState<number | null>(null);
  const [prompt, setPrompt] = useState("");
  const [catalogMessage, setCatalogMessage] = useState("");
  const [audioError, setAudioError] = useState("");

  useEffect(() => {
    let active = true;
    if (isMockMode()) {
      setModels(lipSyncCatalogDemo);
      setCatalogMessage("קטלוג הדגמה — זמינות השרת טרם אומתה");
      return;
    }
    void getVideoModels().then((catalog) => {
      if (!active) return;
      const available = audioReferenceModels(catalog);
      setModels(available);
      if (!available.some((model) => model.id === DEFAULT_LIP_SYNC.model)) {
        const first = available[0];
        if (first) { setModelId(first.id); setResolution(first.supported_resolutions?.[0] ?? "1080p"); }
      }
      if (!available.length) setCatalogMessage("השרת לא החזיר מודלים עם קלט אודיו שאומת");
    }).catch(() => { if (active) setCatalogMessage("לא ניתן לטעון את קטלוג השרת; לא תתאפשר הפעלה"); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    setTotal(null); setAudioError("");
    if (!audio) return;
    const url = URL.createObjectURL(audio);
    const media = document.createElement("audio");
    media.preload = "metadata";
    media.onloadedmetadata = () => {
      if (Number.isFinite(media.duration) && media.duration > 0) setTotal(media.duration);
      else setAudioError("לא ניתן לזהות את משך השיר; ההערכה אינה זמינה");
    };
    media.onerror = () => setAudioError("לא ניתן לקרוא את קובץ השמע");
    media.src = url;
    return () => {
      media.onloadedmetadata = null; media.onerror = null;
      media.removeAttribute("src"); media.load(); URL.revokeObjectURL(url);
    };
  }, [audio]);

  const model = models.find((entry) => entry.id === modelId);
  const range = total == null ? null : selectedAudioRange(total, start, duration, full);
  const estimate = range ? lipSyncEstimate(model, resolution, range.duration) : null;
  const imageValid = visual?.type.startsWith("image/");
  const mp3Valid = audio && (audio.type === "audio/mpeg" || /\.mp3$/i.test(audio.name));
  const inputClass = "min-h-11 w-full rounded-md border border-input bg-background px-3 text-base";
  return <div className="space-y-4 border-t border-border pt-4" aria-label="הכנת קליפ מוזיקלי">
    <div className="grid min-w-0 gap-4 md:grid-cols-2">
      <label className="min-w-0 space-y-2"><span className="block text-sm">מודל עם קלט אודיו</span><select aria-label="מודל סנכרון שפתיים" value={modelId} className={inputClass} disabled={!models.length} onChange={(event) => {
        const next = models.find((entry) => entry.id === event.target.value);
        if (!next) return;
        setModelId(next.id);
        if (!next.supported_resolutions?.includes(resolution)) setResolution(next.supported_resolutions?.[0] ?? "1080p");
      }}>{models.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</select></label>
      <label className="space-y-2"><span className="block text-sm">רזולוציה</span><select aria-label="רזולוציית סנכרון שפתיים" value={resolution} className={inputClass} disabled={!model} onChange={(event) => setResolution(event.target.value)}>{model?.supported_resolutions?.map((value) => <option key={value}>{value}</option>)}</select></label>
    </div>
    {catalogMessage && <p className="text-xs text-muted-foreground">{catalogMessage}</p>}
    <label className="block space-y-2"><span className="text-sm">פרומפט תנועה ושירה</span><textarea aria-label="פרומפט תנועה ושירה" rows={3} value={prompt} onChange={(event) => setPrompt(event.target.value)} className="w-full rounded-md border border-input bg-background p-3 text-base" /></label>
    <fieldset className="flex flex-wrap gap-4"><legend className="mb-2 text-sm">טווח עיבוד</legend>
      <label className="flex min-h-11 items-center gap-2"><input type="radio" name="lip-range" checked={!full} onChange={() => setFull(false)} />קטע ניסיון</label>
      <label className="flex min-h-11 items-center gap-2"><input type="radio" name="lip-range" checked={full} onChange={() => setFull(true)} />השיר המלא</label>
    </fieldset>
    {!full && <div className="grid gap-4 md:grid-cols-2">
      <label className="space-y-2"><span className="block text-sm">נקודת התחלה בשניות</span><input aria-label="נקודת התחלה בשניות" type="number" min={0} step={0.1} value={start} onChange={(event) => setStart(event.target.valueAsNumber)} className={inputClass} /></label>
      <label className="space-y-2"><span className="block text-sm">משך ניסיון בשניות</span><input aria-label="משך ניסיון בשניות" type="number" min={0.1} step={0.1} value={duration} onChange={(event) => setDuration(event.target.valueAsNumber)} className={inputClass} /></label>
    </div>}
    {total != null && <p className="text-sm">משך השיר: {total.toFixed(1)} שניות{range ? ` · לעיבוד: ${range.duration.toFixed(1)} שניות` : " · הקטע חורג מטווח השיר"}</p>}
    {audioError && <p role="alert" className="text-sm text-destructive">{audioError}</p>}
    {visual && !imageValid && <p role="alert" className="text-sm text-destructive">לקליפ מתמונה יש לבחור תמונת מקור</p>}
    {audio && !mp3Valid && <p role="alert" className="text-sm text-destructive">לקליפ המוזיקלי יש לבחור קובץ MP3</p>}
    <div className="space-y-2 border-y border-border py-3" role="status">
      <p className="font-medium">הערכת עלות: {estimate == null ? "ממתינה לשיר ולקטלוג מחירים" : `$${estimate.toFixed(3)}`}</p>
      <p className="text-xs text-muted-foreground">הערכה בלבד לפי משך ורזולוציה, לפני מסים ותוספות; עלות בפועל תתקבל מהמשימה ב־OpenRouter.</p>
    </div>
    <p className="text-sm text-muted-foreground">ממתין לחיבור בטוח ב־VPS: שמירת משימות, חיתוך קטע ניסיון ומניעת חיוב כפול. לא נשלחה משימה בתשלום.</p>
    <Button disabled className="min-h-11">אישור עלות והפעלה · טרם חובר</Button>
    <p className="text-xs text-muted-foreground">לא הוכחה מגבלת אורך ולכן השיר לא יפוצל אוטומטית. איכות השירה בעברית ותנועות הנגינה אינן מובטחות.</p>
  </div>;
}