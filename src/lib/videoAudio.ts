export type AudioTool = "lip" | "clone" | "music" | "beat" | "sfx" | "denoise";
export type AudioSettings = {
  script: string;
  consent: boolean;
  mood: string;
  duration: number;
  instrumental: boolean;
  cutEvery: number;
  sfxVolume: number;
  noise: boolean;
  echo: boolean;
  isolate: boolean;
};

export const DEFAULT_AUDIO_SETTINGS: AudioSettings = {
  script: "", consent: false, mood: "cinematic", duration: 30,
  instrumental: true, cutEvery: 4, sfxVolume: 30,
  noise: true, echo: false, isolate: false,
};

export type AudioInputs = { visual: boolean; audio: boolean };

export function validateAudioDemo(tool: AudioTool, settings: AudioSettings, inputs: AudioInputs): string | null {
  if ((tool === "lip" || tool === "beat" || tool === "sfx") && !inputs.visual) return "בחר תמונה או סרטון מקור";
  if ((tool === "lip" || tool === "clone" || tool === "beat" || tool === "denoise") && !inputs.audio) return "בחר קובץ שמע";
  if (tool === "clone" && !settings.consent) return "נדרש אישור לשימוש בקול";
  if (tool === "clone" && !settings.script.trim()) return "כתוב את הטקסט לקריינות";
  if (tool === "music" && (!Number.isFinite(settings.duration) || settings.duration < 3 || settings.duration > 180)) return "בחר משך בין 3 ל־180 שניות";
  if (tool === "denoise" && !settings.noise && !settings.echo && !settings.isolate) return "בחר לפחות פעולת ניקוי אחת";
  return null;
}

export function validateAudioFile(file: Pick<File, "type" | "size">, kind: "visual" | "audio", videoOnly = false): string | null {
  const accepted = kind === "audio" ? file.type.startsWith("audio/") : file.type.startsWith("video/") || (!videoOnly && file.type.startsWith("image/"));
  if (!accepted) return kind === "audio" ? "בחר קובץ שמע" : videoOnly ? "בחר קובץ וידאו" : "בחר תמונה או סרטון";
  if (file.size > 25 * 1024 * 1024) return "בחר קובץ עד 25MB להדגמה";
  return null;
}

// These are sample markers only, never analysis of an uploaded track.
export function sampleBeatCuts(markers: readonly number[], every: number, duration: number): number[] {
  if (!Number.isInteger(every) || every < 1) return [];
  return markers.filter((time, index) => index > 0 && index % every === 0 && time < duration);
}