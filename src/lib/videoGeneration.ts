export type ReferenceImage = { name: string; dataUrl: string };

export const CAMERA_PRESETS = [
  { id: "orbit", label: "סיבוב רחפן", prompt: "Smooth drone orbit around the subject" },
  { id: "fpv", label: "טיסת FPV", prompt: "First-person FPV camera flight through the scene" },
  { id: "dolly", label: "זום דרמטי", prompt: "Cinematic dolly zoom keeping the subject framed" },
  { id: "pan-left", label: "פנורמה שמאלה", prompt: "Slow camera pan to the left" },
  { id: "pan-right", label: "פנורמה ימינה", prompt: "Slow camera pan to the right" },
  { id: "hero", label: "זווית נמוכה", prompt: "Low-angle hero shot looking up at the subject" },
] as const;

export const STYLE_PRESETS = [
  { id: "cinematic", label: "קולנועי", prompt: "Cinematic film photography" },
  { id: "realistic", label: "מציאותי", prompt: "Photorealistic natural detail" },
  { id: "animation", label: "אנימציה", prompt: "Stylized animated film" },
  { id: "cyberpunk", label: "סייברפאנק", prompt: "Cyberpunk city aesthetic with neon accents" },
] as const;

export const LIGHTING_PRESETS = [
  { id: "golden", label: "שעת הזהב", prompt: "Warm golden-hour sunlight" },
  { id: "daylight", label: "אור יום", prompt: "Soft natural daylight" },
  { id: "moody", label: "דרמטי", prompt: "Moody cinematic lighting with deep contrast" },
  { id: "studio", label: "אולפן", prompt: "Controlled soft studio lighting" },
] as const;

export interface GenerationSettings {
  camera: string;
  style: string;
  lighting: string;
  lastFrame: ReferenceImage | null;
  character: ReferenceImage | null;
  preserveClothing: boolean;
}

export const EMPTY_GENERATION: GenerationSettings = {
  camera: "", style: "", lighting: "", lastFrame: null, character: null, preserveClothing: true,
};

export function hasGenerationSettings(settings: GenerationSettings): boolean {
  return Boolean(settings.camera || settings.style || settings.lighting || settings.lastFrame || settings.character);
}

export function composeGenerationPrompt(prompt: string, settings: GenerationSettings): string {
  return [
    prompt.trim(),
    CAMERA_PRESETS.find((item) => item.id === settings.camera)?.prompt,
    STYLE_PRESETS.find((item) => item.id === settings.style)?.prompt,
    LIGHTING_PRESETS.find((item) => item.id === settings.lighting)?.prompt,
    settings.character ? `Preserve the identity and facial features of the reference character.${settings.preserveClothing ? " Preserve the reference clothing as well." : ""}` : "",
    settings.lastFrame ? "End the shot at the supplied final frame with a smooth continuous transition." : "",
  ].filter(Boolean).join(". ");
}

export function validateGenerationImage(file: Pick<File, "type" | "size">): string | null {
  if (!file.type.startsWith("image/")) return "אפשר לצרף רק תמונה";
  if (file.size > 5 * 1024 * 1024) return "התמונה גדולה מ־5MB";
  return null;
}