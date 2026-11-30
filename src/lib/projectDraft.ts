// Keeps the editor's unsaved work (trims, order, captions) in the browser so a refresh or an accidental tab close
// doesn't lose it. Exported jobs are never lost this way: the server already keeps them (GET /api/videos/edit).
// Nothing here is sent anywhere; it is local to this browser only.
import type { TCaption, TClip } from "@/lib/timeline";
import type { CaptionStyle, EditFormat, EditTransitionType, TranscribeLang } from "@/lib/videoEdit";

const KEY = "mai-video-editor-draft-v1";

export interface ProjectDraft {
  clips: TClip[]; captions: TCaption[]; capStyle: CaptionStyle; lang: TranscribeLang;
  transition: EditTransitionType; tSeconds: number; format: EditFormat;
}

export function saveDraft(d: ProjectDraft): void {
  try { localStorage.setItem(KEY, JSON.stringify(d)); } catch { /* storage unavailable or full: the draft just isn't saved */ }
}

export function loadDraft(): ProjectDraft | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const d = JSON.parse(raw) as Partial<ProjectDraft> | null;
    if (!d || !Array.isArray(d.clips) || !d.clips.length) return null;
    return {
      clips: d.clips, captions: Array.isArray(d.captions) ? d.captions : [],
      capStyle: d.capStyle && typeof d.capStyle === "object" ? d.capStyle : { size: "medium", position: "bottom", bg: "box" },
      lang: d.lang === "en" ? "en" : "he",
      transition: d.transition === "fade" ? "fade" : "none",
      tSeconds: typeof d.tSeconds === "number" && d.tSeconds > 0 ? d.tSeconds : 1,
      format: d.format === "gif" ? "gif" : "mp4",
    };
  } catch { return null; }
}

export function clearDraft(): void {
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
}
