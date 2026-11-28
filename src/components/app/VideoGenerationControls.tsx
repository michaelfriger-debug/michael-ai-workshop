import { useRef } from "react";
import { Camera, ImagePlus, Sun, UserRound, X, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { CAMERA_PRESETS, STYLE_PRESETS, LIGHTING_PRESETS, EMPTY_GENERATION, validateGenerationImage, type GenerationSettings, type ReferenceImage } from "@/lib/videoGeneration";

function ReferencePicker({ label, value, onChange, disabled }: { label: string; value: ReferenceImage | null; onChange: (image: ReferenceImage | null) => void; disabled: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const version = useRef(0);
  const read = (file: File | undefined) => {
    if (!file) return;
    const error = validateGenerationImage(file);
    if (error) { toast.error(error); return; }
    const request = ++version.current;
    const reader = new FileReader();
    reader.onload = () => {
      if (version.current === request && typeof reader.result === "string") onChange({ name: file.name, dataUrl: reader.result });
    };
    reader.onerror = () => toast.error("קריאת התמונה נכשלה");
    reader.readAsDataURL(file);
  };
  return <div className="min-w-0">
    <div className="mb-2 text-sm font-medium">{label}</div>
    {value ? <div className="flex min-w-0 items-center gap-2 rounded-md border border-border p-2">
      <img src={value.dataUrl} alt={label} className="size-16 shrink-0 rounded object-contain" />
      <span className="min-w-0 flex-1 break-all text-xs">{value.name}</span>
      <Button type="button" variant="ghost" size="icon" className="size-11 shrink-0" aria-label={`הסר ${label}`} disabled={disabled} onClick={() => { version.current++; onChange(null); }}><X /></Button>
    </div> : <Button type="button" variant="outline" className="min-h-11 w-full" disabled={disabled} onClick={() => input.current?.click()}><ImagePlus />{`העלה ${label}`}</Button>}
    <input ref={input} type="file" accept="image/*" aria-label={`קובץ ${label}`} hidden disabled={disabled} onChange={(event) => { read(event.target.files?.[0]); event.target.value = ""; }} />
  </div>;
}

function Presets({ label, options, value, onChange, disabled }: { label: string; options: readonly { id: string; label: string }[]; value: string; onChange: (id: string) => void; disabled: boolean }) {
  return <fieldset disabled={disabled} className="min-w-0">
    <legend className="mb-2 text-sm font-medium">{label}</legend>
    <div className="flex flex-wrap gap-2">{options.map((option) => <Button key={option.id} type="button" variant="outline" aria-pressed={value === option.id} className={cn("min-h-11", value === option.id && "border-primary bg-accent")} onClick={() => onChange(value === option.id ? "" : option.id)}>{option.label}</Button>)}</div>
  </fieldset>;
}

export function VideoGenerationControls({ value, onChange, disabled, demoMode }: { value: GenerationSettings; onChange: (settings: GenerationSettings) => void; disabled: boolean; demoMode: boolean }) {
  const patch = (part: Partial<GenerationSettings>) => onChange({ ...value, ...part });
  return <details className="mt-5 border-y border-border py-3" open>
    <summary className="min-h-11 cursor-pointer text-sm font-semibold">בימוי ותמונות ייחוס <span className="text-xs font-normal text-muted-foreground">· הדגמה</span></summary>
    {!demoMode && <p role="status" className="mb-3 text-sm text-muted-foreground">האפשרויות החדשות זמינות להדגמה בלבד; הפקה איתן בשרת טרם חוברה.</p>}
    <div className="space-y-5">
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <ReferencePicker label="תמונת סיום" value={value.lastFrame} onChange={(lastFrame) => patch({ lastFrame })} disabled={disabled} />
        <ReferencePicker label="תמונת דמות" value={value.character} onChange={(character) => patch({ character })} disabled={disabled} />
      </div>
      {value.character && <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm"><UserRound className="size-4" /><input type="checkbox" checked={value.preserveClothing} disabled={disabled} onChange={(event) => patch({ preserveClothing: event.target.checked })} className="size-4 accent-primary" />שמירה גם על הבגדים</label>}
      <div className="flex items-start gap-2"><Camera className="mt-1 size-4 shrink-0 text-muted-foreground" /><Presets label="תנועת מצלמה" options={CAMERA_PRESETS} value={value.camera} onChange={(camera) => patch({ camera })} disabled={disabled} /></div>
      <Presets label="סגנון חזותי" options={STYLE_PRESETS} value={value.style} onChange={(style) => patch({ style })} disabled={disabled} />
      <div className="flex items-start gap-2"><Sun className="mt-1 size-4 shrink-0 text-muted-foreground" /><Presets label="תאורה" options={LIGHTING_PRESETS} value={value.lighting} onChange={(lighting) => patch({ lighting })} disabled={disabled} /></div>
      <Button type="button" variant="ghost" className="min-h-11" disabled={disabled} onClick={() => onChange({ ...EMPTY_GENERATION })}><RotateCcw />אפס הגדרות בימוי</Button>
    </div>
  </details>;
}