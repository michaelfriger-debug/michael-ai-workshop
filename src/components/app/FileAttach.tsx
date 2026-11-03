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

export function useTextFiles() {
  const [files, setFiles] = useState<TextFile[]>([]);
  const add = async (list: FileList | null) => {
    for (const f of Array.from(list ?? [])) {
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
  return { files, add, remove: (i: number) => setFiles((p) => p.filter((_, j) => j !== i)), clear: () => setFiles([]) };
}

export function AttachButton({ onFiles, disabled, className }: { onFiles: (l: FileList | null) => void; disabled?: boolean; className?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" onClick={() => ref.current?.click()} disabled={disabled} aria-label="צרף קובץ" title="צרף קובץ"
        className={cn("grid size-11 shrink-0 place-items-center rounded-full border border-border hover:bg-accent disabled:opacity-50", className)}>
        <Paperclip className="size-4" />
      </button>
      <input ref={ref} type="file" multiple hidden accept={TEXT_ATTACH_ACCEPT} onChange={(e) => { onFiles(e.target.files); e.target.value = ""; }} />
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
