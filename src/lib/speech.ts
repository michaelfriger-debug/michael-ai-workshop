export const SPEECH_RATES = [0.8, 1, 1.15] as const;
export const HEBREW_WORDS_PER_SECOND = 2.35;

const DIGITS = ["אפס", "אחד", "שניים", "שלושה", "ארבעה", "חמישה", "שישה", "שבעה", "שמונה", "תשעה"];
const TEENS = ["עשרה", "אחד עשר", "שנים עשר", "שלושה עשר", "ארבעה עשר", "חמישה עשר", "שישה עשר", "שבעה עשר", "שמונה עשר", "תשעה עשר"];
const TENS = ["", "", "עשרים", "שלושים", "ארבעים", "חמישים", "שישים", "שבעים", "שמונים", "תשעים"];
export function hebrewNumber(n: number): string {
  if (!Number.isInteger(n) || n < 0 || n > 999999) return String(n);
  if (n < 10) return DIGITS[n]!;
  if (n < 20) return TEENS[n - 10]!;
  if (n < 100) return TENS[Math.floor(n / 10)]! + (n % 10 ? " ו" + hebrewNumber(n % 10) : "");
  if (n < 1000) {
    const hundreds = ["", "מאה", "מאתיים", "שלוש מאות", "ארבע מאות", "חמש מאות", "שש מאות", "שבע מאות", "שמונה מאות", "תשע מאות"];
    return hundreds[Math.floor(n / 100)]! + (n % 100 ? " ו" + hebrewNumber(n % 100) : "");
  }
  const thousands = Math.floor(n / 1000);
  const prefix = thousands === 1 ? "אלף" : thousands === 2 ? "אלפיים" : thousands < 11
    ? ["", "", "", "שלושת", "ארבעת", "חמשת", "ששת", "שבעת", "שמונת", "תשעת", "עשרת"][thousands] + " אלפים"
    : hebrewNumber(thousands) + " אלף";
  return prefix + (n % 1000 ? " ו" + hebrewNumber(n % 1000) : "");
}

/** Conservative normalization: punctuation, isolated numbers and long-clause connectors only. */
export function normalizeNarration(input: string): string {
  let text = input.normalize("NFC")
    .replace(/<[^>]*>/g, " ")
    .replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, "")
    .replace(/[*_#`~^|]/g, "")
    .replace(/[–—]/g, ", ")
    .replace(/\.{2,}/g, ".")
    .replace(/([!?])\1+/g, "$1")
    .replace(/[,;]+/g, ",")
    .replace(/(^|[\s(])([+-]?\d{1,6}(?:\.\d+)?)(?=$|[\s,;!?)]|\.(?!\d))/g, (_, prefix: string, token: string) => {
      const sign = token.startsWith("-") ? "מינוס " : token.startsWith("+") ? "פלוס " : "";
      const [integer, fraction] = token.replace(/^[+-]/, "").split(".");
      // Preserve IDs with leading zeros; they need explicit reading instructions.
      if (integer!.length > 1 && integer!.startsWith("0")) return prefix + token;
      return prefix + sign + hebrewNumber(Number(integer)) + (fraction ? " נקודה " + fraction.split("").map((d) => DIGITS[Number(d)]).join(" ") : "");
    })
    .replace(/\s+([,.!?;:])/g, "$1")
    .replace(/([,;:!?])(?=[\p{L}])/gu, "$1 ")
    .replace(/\s+/g, " ").trim();
  const words = text.split(" ");
  let phraseWords = 0;
  text = words.map((word, i) => {
    if (phraseWords >= 10 && /^(אבל|ולכן|ואז|כאשר|כדי|מפני|אולם|בנוסף)$/.test(word) && i > 0) {
      phraseWords = 1; return ", " + word;
    }
    phraseWords++;
    if (/[,.!?;:]$/.test(word)) phraseWords = 0;
    return word;
  }).join(" ").replace(/\s+,/g, ",").trim();
  if (text && !/[.!?]$/.test(text)) text += ".";
  return text;
}

export function speechFit(input: string, duration: number | null, rate = 1) {
  const text = normalizeNarration(input);
  const words = (text.match(/[\p{L}\p{N}]+(?:[׳״'-][\p{L}\p{N}]+)*/gu) || []).length;
  const commas = (text.match(/[,;:]/g) || []).length;
  const sentences = (text.match(/[.!?]/g) || []).length;
  const seconds = words ? (words / HEBREW_WORDS_PER_SECOND + commas * 0.18 + Math.max(0, sentences - 1) * 0.3) / rate : 0;
  return { text, words, seconds, tooLong: duration != null && duration > 0 && seconds > duration };
}

export function speechSentences(input: string): string[] {
  return normalizeNarration(input).match(/[^.!?]+[.!?]?/g)?.map((s) => s.trim()).filter(Boolean) ?? [];
}
