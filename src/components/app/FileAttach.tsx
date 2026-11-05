import { useRef, useState } from "react";
import { FileText, Paperclip, X } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { ARCHIVE_ACCEPT, archiveToText, extractArchive, isArchive } from "@/lib/archive";

/** Team/bot endpoints accept only text, so attached files are read in the browser and inlined into the message. */
export const TEXT_ATTACH_ACCEPT = ".txt,.md,.csv,.json,.html,.css,.js,.ts,.tsx,.jsx,.py,.xml,.yaml,.yml,.log,.sql,text/*," + ARCHIVE_ACCEPT;
export const MAX_TEXT_ATTACH = 200 * 1024;

export interface TextFile { name: string; content: string }

export function withFiles(text: string, files: TextFile[]): string {
  if (!files.length) return text;
  const blocks = files.map((f) => `📎 ${f.name}:\n\`\`\`\n${f.content}\n\`\`\``).join("\n\n");
  return text ? `${text}\n\n${blocks}` : blocks;
}

/** PNG images sent separately from the text (direct bot chat only). publication_approved stays false. */
export interface ImageFile { name: string; type: "image/png"; size: number; dataUrl: string; publication_approved: false }
export const MAX_IMAGE_ATTACH = 10 * 1024 * 1024;
const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
export function isPngBytes(b: Uint8Array): boolean { return b.length >= 8 && PNG_SIG.every((v, i) => b[i] === v); }
export const isPngName = (n: string) => /\.png$/i.test(n);

async function readPng(f: File): Promise<ImageFile> {
  if (f.size > MAX_IMAGE_ATTACH) throw new Error(`${f.name} גדול מ-10MB`);
  const bytes = new Uint8Array(await f.arrayBuffer());
  if (!isPngBytes(bytes)) throw new Error(`${f.name} אינו קובץ PNG תקין`);
  let bin = ""; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { name: f.name, type: "image/png", size: f.size, dataUrl: `data:image/png;base64,${btoa(bin)}`, publication_approved: false };
}

export function useTextFiles(opts: { images?: boolean } = {}) {
  const [files, setFiles] = useState<TextFile[]>([]);
  const [images, setImages] = useState<ImageFile[]>([]);
  const add = async (list: FileList | null) => {
    for (const f of Array.from(list ?? [])) {
      if (opts.images && (isPngName(f.name) || f.type === "image/png")) {
        try { const img = await readPng(f); setImages((p) => [...p, img]); }
        catch (e) { toast.error(e instanceof Error ? e.message : `לא ניתן לקרוא את ${f.name}`); }
        continue;
      }
      if (isArchive(f.name)) {
        const id = toast.loading(`מחלץ את ${f.name}…`);
        try {
          const r = archiveToText(f.name, await extractArchive(f));
          if (!r.count) toast.error(`אין קבצי טקסט בתוך ${f.name}`, { id });
          else { setFiles((p) => [...p, { name: f.name, content: r.content }]); toast.success(`חולצו ${r.count} קבצים מ-${f.name}`, { id }); }
        } catch (e) { toast.error(e instanceof Error ? e.message : "החילוץ נכשל", { id }); }
        continue;
      }
      if (f.size > MAX_TEXT_ATTACH) { toast.error(`${f.name} גדול מ-200KB`); continue; }
      try {
        const content = await f.text();
        if (content.includes("\u0000")) { toast.error(`${f.name} אינו קובץ טקסט`); continue; }
        setFiles((p) => [...p, { name: f.name, content }]);
      } catch { toast.error(`לא ניתן לקרוא את ${f.name}`); }
    }
  };
  return {
    files, images, add,
    remove: (i: number) => setFiles((p) => p.filter((_, j) => j !== i)),
    removeImage: (i: number) => setImages((p) => p.filter((_, j) => j !== i)),
    clear: () => { setFiles([]); setImages([]); },
  };
}

export function ImageChips({ images, onRemove }: { images: ImageFile[]; onRemove: (i: number) => void }) {
  if (!images.length) return null;
  return (
    <div className="mb-2 flex flex-wrap gap-2">
      {images.map((m, i) => (
        <div key={i} className="flex max-w-full items-center gap-2 rounded-lg border border-border bg-muted p-1.5 text-xs">
          <img src={m.dataUrl} alt={m.name} className="size-12 rounded object-cover" />
          <div className="min-w-0">
            <div className="truncate font-medium">{m.name}</div>
            <div className="text-muted-foreground">{(m.size / 1024).toFixed(1)}KB · בדיקה פנימית</div>
          </div>
          <button type="button" onClick={() => onRemove(i)} aria-label={`הסר ${m.name}`} className="grid size-8 place-items-center rounded-full hover:bg-accent"><X className="size-3.5" /></button>
        </div>
      ))}
    </div>
  );
}

export function AttachButton({ onFiles, disabled, className, images }: { onFiles: (l: FileList | null) => void; disabled?: boolean; className?: string; images?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" onClick={() => ref.current?.click()} disabled={disabled} aria-label="צרף קובץ" title="צרף קובץ"
        className={cn("grid size-11 shrink-0 place-items-center rounded-full border border-border hover:bg-accent disabled:opacity-50", className)}>
        <Paperclip className="size-4" />
      </button>
      <input ref={ref} type="file" multiple hidden accept={images ? `${TEXT_ATTACH_ACCEPT},.png,image/png` : TEXT_ATTACH_ACCEPT} onChange={(e) => { onFiles(e.target.files); e.target.value = ""; }} />
    </>
  );
}

export function FileChips({ files, onRemove }: { files: TextFile[]; onRemove: (i: number) => void }) {
  if (!files.length) return null;
  return (
    <div className="mb-2 flex flex-wrap gap-1.5">
      {files.map((f, i) => (
        <span key={i} className="flex min-h-8 max-w-full items-center gap-1 rounded-full border border-border bg-muted px-2 text-xs">
          <FileText className="size-3.5 shrink-0" /><span className="truncate">{f.name}</span>
          <button type="button" onClick={() => onRemove(i)} aria-label={`הסר ${f.name}`} className="grid size-6 place-items-center rounded-full hover:bg-accent"><X className="size-3" /></button>
        </span>
      ))}
    </div>
  );
}
