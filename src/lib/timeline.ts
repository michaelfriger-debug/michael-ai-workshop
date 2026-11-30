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
