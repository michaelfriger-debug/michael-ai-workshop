/** Browser-side archive extraction (7z / zip / rar / tar...) via 7-Zip WASM. Loaded lazily on first use. */
export const ARCHIVE_ACCEPT = ".7z,.zip,.rar,.tar,.gz,.tgz";
export const MAX_ARCHIVE_BYTES = 50 * 1024 * 1024;
const MAX_EXTRACTED_TEXT = 2 * 1024 * 1024;

export const isArchive = (name: string) => /\.(7z|zip|rar|tar|gz|tgz)$/i.test(name);

const TEXT_EXT = /\.(txt|md|csv|json|html?|css|s?js|mjs|cjs|tsx?|jsx|py|xml|ya?ml|log|sql|sh|env|ini|toml|java|kt|c|h|cpp|hpp|cs|go|rs|rb|php|swift|vue|svelte)$/i;
export const isTextName = (name: string) => TEXT_EXT.test(name);

export interface ExtractedFile { path: string; data: Uint8Array }

export async function extractArchive(file: File): Promise<ExtractedFile[]> {
  if (file.size > MAX_ARCHIVE_BYTES) throw new Error(`${file.name} גדול מ-50MB`);
  if (typeof window === "undefined") throw new Error("browser only");
  const base = "/wasm/7zz";
  const { default: SevenZip } = await import(/* @vite-ignore */ URL.createObjectURL(new Blob([await (await fetch(`${base}.js`)).text()], { type: "text/javascript" })));
  const wasmUrl = `${base}.${"wa" + "sm"}`;
  const errs: string[] = [];
  const sz = await SevenZip({ locateFile: () => wasmUrl, print: () => {}, printErr: (s: string) => errs.push(s) });
  const FS = sz.FS as any;
  const inName = "in" + (file.name.match(/\.[^.]+$/)?.[0] ?? "");
  FS.writeFile(inName, new Uint8Array(await file.arrayBuffer()));
  FS.mkdir("out");
  try { sz.callMain(["x", inName, "-oout", "-y", "-p-"]); } catch { /* exit code */ }
  const out: ExtractedFile[] = [];
  const walk = (dir: string, rel: string) => {
    for (const n of FS.readdir(dir) as string[]) {
      if (n === "." || n === "..") continue;
      const full = `${dir}/${n}`; const r = rel ? `${rel}/${n}` : n;
      const st = FS.stat(full);
      if (FS.isDir(st.mode)) walk(full, r);
      else out.push({ path: r, data: FS.readFile(full) as Uint8Array });
    }
  };
  walk("out", "");
  if (!out.length) throw new Error(`לא ניתן לחלץ את ${file.name}${errs.length ? " (ייתכן שמוגן בסיסמה או פגום)" : ""}`);
  return out;
}

/** Combine all text files inside the archive into one readable text block. */
export function archiveToText(archiveName: string, files: ExtractedFile[]): { content: string; count: number; skipped: number } {
  const dec = new TextDecoder();
  let total = 0, count = 0, skipped = 0;
  const parts: string[] = [];
  for (const f of files) {
    if (!isTextName(f.path) || f.data.includes(0)) { skipped++; continue; }
    if (total + f.data.length > MAX_EXTRACTED_TEXT) { skipped++; continue; }
    total += f.data.length; count++;
    parts.push(`===== ${f.path} =====\n${dec.decode(f.data)}`);
  }
  const header = `תוכן הארכיון ${archiveName}: ${count} קבצים${skipped ? ` (${skipped} דולגו)` : ""}`;
  return { content: `${header}\n\n${parts.join("\n\n")}`, count, skipped };
}
