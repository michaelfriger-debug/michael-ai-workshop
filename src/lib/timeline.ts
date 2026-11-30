import type { EditSource } from "@/lib/videoEdit";

export interface TClip { uid: string; source: EditSource; label: string; duration: number; start: number; end: number; speed: number }

export const MIN_CLIP = 0.2;
export const r1 = (x: number) => Math.round(x * 10) / 10;
export const effLen = (c: TClip) => Math.max(0, (c.end - c.start) / c.speed);
export const sourceKey = (s: EditSource) => ("upload_id" in s ? s.upload_id : s.job_id);

/** Start offset of each clip on the timeline (hard cuts, no transition overlap). */
export function offsets(clips: TClip[]): number[] {
  const out: number[] = []; let acc = 0;
  for (const c of clips) { out.push(acc); acc += effLen(c); }
  return out;
}
export const timelineLength = (clips: TClip[]) => clips.reduce((s, c) => s + effLen(c), 0);

/** Which clip a timeline time falls in, and the matching time inside the source file. */
export function locate(clips: TClip[], t: number): { index: number; sourceTime: number } | null {
  if (!clips.length) return null;
  const offs = offsets(clips);
  let i = clips.length - 1;
  for (let k = 0; k < clips.length; k++) { if (t < offs[k]! + effLen(clips[k]!)) { i = k; break; } }
  const c = clips[i]!;
  const within = Math.min(Math.max(0, t - offs[i]!), effLen(c));
  return { index: i, sourceTime: c.start + within * c.speed };
}

/** Split the clip under `t` in two. Returns null when either half would be shorter than MIN_CLIP. */
export function splitAt(clips: TClip[], t: number, newUid: string): TClip[] | null {
  const loc = locate(clips, t); if (!loc) return null;
  const c = clips[loc.index]!; const s = r1(loc.sourceTime);
  if (s - c.start < MIN_CLIP || c.end - s < MIN_CLIP) return null;
  const next = [...clips];
  next.splice(loc.index, 1, { ...c, end: s }, { ...c, uid: newUid, start: s });
  return next;
}

export function clampStart(c: TClip, v: number) { return r1(Math.min(Math.max(0, v), c.end - MIN_CLIP)); }
export function clampEnd(c: TClip, v: number) { return r1(Math.max(Math.min(c.duration, v), c.start + MIN_CLIP)); }

// ---------- captions ----------
export interface TCaption { uid: string; start: number; end: number; text: string }
export interface Segment { start: number; end: number; text: string }
export const CAPTION_MIN = 0.2;

/** Recognised speech lives in source-file time. Map the parts that fall inside a clip of that source onto the timeline. */
export function captionsFromSegments(segs: Segment[], clips: TClip[], key: string): Segment[] {
  const offs = offsets(clips); const out: Segment[] = [];
  clips.forEach((c, i) => {
    if (sourceKey(c.source) !== key) return;
    for (const g of segs) {
      const a = Math.max(g.start, c.start), b = Math.min(g.end, c.end);
      if (b - a < CAPTION_MIN) continue;
      out.push({ start: r1b(offs[i]! + (a - c.start) / c.speed), end: r1b(offs[i]! + (b - c.start) / c.speed), text: g.text });
    }
  });
  return out.sort((x, y) => x.start - y.start);
}
const r1b = (x: number) => Math.round(x * 100) / 100;

/** The timeline has hard cuts; a crossfade overlaps clips by `td` seconds each, so later captions move earlier by td per clip boundary. */
export function toOutputCaptions(caps: TCaption[], clips: TClip[], td: number): Segment[] {
  const offs = offsets(clips); const total = timelineLength(clips) - td * Math.max(0, clips.length - 1);
  const idx = (t: number) => { let i = 0; for (let k = 0; k < clips.length; k++) if (t >= offs[k]! - 1e-6) i = k; return i; };
  return caps.map((c) => {
    const s = Math.max(0, c.start - td * idx(c.start));
    const e = Math.min(total, c.end - td * idx(Math.max(c.start, c.end - 1e-3)));
    return { start: r1b(s), end: r1b(e), text: c.text };
  }).filter((c) => c.end - c.start >= CAPTION_MIN);
}
