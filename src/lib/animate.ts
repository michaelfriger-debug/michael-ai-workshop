// Pure helpers for the image-to-video page (/animate). Everything here comes from the server catalog.
export interface I2VModel {
  id: string; name: string; durations: number[]; resolutions: string[]; aspect_ratios: string[];
  price_per_second_usd: Record<string, number>; image_fee_usd?: number;
}
export interface I2VStudio {
  enabled: boolean; cap_usd?: number; max_image_bytes: number; image_types?: string[];
  defaults: { model: string; resolution?: string; duration_seconds?: number; aspect_ratio?: string };
  models: I2VModel[];
}
export const ALLOWED_RES = ["1080p", "4K"];
export const ACCEPTED_TYPES = ["image/jpeg", "image/png"];

export function readStudio(json: unknown): { studio: I2VStudio; model: I2VModel } | null {
  const s = (json as { studio?: { image_to_video?: I2VStudio } } | null)?.studio?.image_to_video;
  // enabled:false still shows the form; the server answers generation_disabled on confirm.
  if (!s || !Array.isArray(s.models)) return null;
  const model = s.models.find((m) => m.id === s.defaults?.model);
  return model ? { studio: s, model } : null;
}
export const resolutionsFor = (m: I2VModel) => m.resolutions.filter((r) => ALLOWED_RES.includes(r));
export function defaultResolution(m: I2VModel) {
  const r = resolutionsFor(m); return r.includes("1080p") ? "1080p" : r[0];
}
export function estimatePrice(m: I2VModel, duration: number, resolution: string): number | null {
  const p = m.price_per_second_usd?.[resolution];
  if (typeof p !== "number") return null;
  return Math.round((duration * p + (m.image_fee_usd ?? 0)) * 100) / 100;
}
export const usd = (n: number) => `$${n.toFixed(2)}`;

export function errorMessage(code: string | undefined, status?: number, extra?: { estimated?: number; cap?: number }): string {
  if (status === 401) return "צריך להתחבר מחדש";
  switch (code) {
    case "generation_disabled": return "יצירה בתשלום עדיין כבויה בשרת. לא נשלח דבר ולא חויבת.";
    case "price_changed": return "המחיר השתנה – אשר שוב";
    case "over_budget_cap": return `המחיר (${extra?.estimated != null ? usd(extra.estimated) : "?"}) מעל התקרה (${extra?.cap != null ? usd(extra.cap) : "?"}). קצר את המשך או בחר 1080p.`;
    case "catalog_unavailable": return "לא ניתן לאמת מחיר כרגע. נסה שוב בעוד דקה.";
    case "quote_expired": return "הצעת המחיר פגה";
    case "confirmation_mismatch": case "duration_not_supported": case "resolution_not_supported":
    case "aspect_ratio_not_supported": case "model_not_available": return "ההגדרות השתנו, בחר שוב";
    case "image_too_large_for_video": return "התמונה גדולה מדי";
    case "too_many_active_jobs": return "יש כבר סרטונים בעבודה. נסה בעוד כמה דקות.";
    default: return "הבקשה נכשלה. נסה שוב.";
  }
}
export const RELOAD_CODES = ["confirmation_mismatch", "duration_not_supported", "resolution_not_supported", "aspect_ratio_not_supported", "model_not_available"];
export const TERMINAL = ["completed", "failed", "uncertain", "cancelled", "quote_expired"];
export const STATUS_HE: Record<string, string> = {
  quoted: "ממתין לאישור", processing: "בעבודה", pending: "בעבודה", in_progress: "בעבודה",
  completed: "מוכן", failed: "נכשל", uncertain: "לא ודאי", cancelled: "בוטל", quote_expired: "פג תוקף",
};
export const isI2V = (kind?: string) => kind === "image_to_video" || kind === "i2v";

/** Shrinks only images above maxBytes: JPEG 0.92, long side ≤ 3840, then step down until it fits. */
export async function fitImage(file: File, maxBytes: number): Promise<Blob> {
  if (file.size <= maxBytes) return file;
  const bmp = await createImageBitmap(file);
  let scale = Math.min(1, 3840 / Math.max(bmp.width, bmp.height));
  for (let i = 0; i < 12; i++) {
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
    c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/jpeg", 0.92));
    if (blob && blob.size <= maxBytes) return blob;
    scale *= 0.85;
  }
  throw new Error("too_large");
}
