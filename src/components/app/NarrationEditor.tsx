import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  normalizeNarration,
  SPEECH_RATES,
  speechFit,
  speechSentences,
} from "@/lib/speech";

type Props = {
  value: string;
  onChange: (text: string) => void;
  duration: number | null;
  rate: number;
  onRateChange: (rate: number) => void;
  disabled?: boolean;
};

export function NarrationEditor({
  value,
  onChange,
  duration,
  rate,
  onRateChange,
  disabled = false,
}: Props) {
  const [available, setAvailable] = useState(false);
  const [playing, setPlaying] = useState(false);

  const token = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const utterance = useRef<SpeechSynthesisUtterance | null>(null);
  const speaking = useRef(false);

  const fit = speechFit(value, duration);
  const previewFit = speechFit(value, duration, rate);

  const stop = () => {
    token.current++;

    if (timer.current != null) {
      clearTimeout(timer.current);
    }

    if (
      speaking.current &&
      typeof window !== "undefined" &&
      "speechSynthesis" in window
    ) {
      window.speechSynthesis.cancel();
    }

    speaking.current = false;
    utterance.current = null;
    setPlaying(false);
  };

  useEffect(() => {
    setAvailable(
      "speechSynthesis" in window &&
      "SpeechSynthesisUtterance" in window,
    );

    return () => {
      token.current++;

      if (timer.current != null) {
        clearTimeout(timer.current);
      }

      if (speaking.current && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  useEffect(() => {
    stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, rate]);

  const preview = () => {
    if (!available || !value.trim()) return;

    stop();
    window.speechSynthesis.cancel();

    const session = ++token.current;
    const sentences = speechSentences(value);

    const voice = window.speechSynthesis
      .getVoices()
      .find((candidate) => /^he(?:-|$)/i.test(candidate.lang));

    if (!voice) {
      toast(
        "לא נמצא קול עברי מותקן. הדפדפן ינסה לבחור קול לפי השפה.",
      );
    }

    setPlaying(true);
    speaking.current = true;

    const say = (index: number) => {
      if (session !== token.current) return;

      const text = sentences[index];

      if (!text) {
        speaking.current = false;
        utterance.current = null;
        setPlaying(false);
        return;
      }

      const next = new SpeechSynthesisUtterance(text);
      next.lang = "he-IL";
      next.rate = rate;

      if (voice) {
        next.voice = voice;
      }

      next.onend = () => {
        if (session === token.current) {
          timer.current = setTimeout(() => say(index + 1), 250);
        }
      };

      next.onerror = (event) => {
        if (session !== token.current) return;

        speaking.current = false;
        setPlaying(false);

        if (
          event.error !== "interrupted" &&
          event.error !== "canceled"
        ) {
          toast.error(
            "הדפדפן לא הצליח להשמיע את הדוגמה. בדוק שמותקן קול עברי.",
          );
        }
      };

      utterance.current = next;
      window.speechSynthesis.speak(next);
    };

    say(0);
  };

  return (
    <div className="mt-2 space-y-2" dir="rtl">
      <label className="block text-sm">
        קריינות בעברית
        <textarea
          value={value}
          onChange={(event) => onChange(event.target.value)}
          disabled={disabled}
          rows={2}
          className="mt-1 w-full resize-y rounded-lg border border-input bg-background px-3 py-2 text-sm disabled:opacity-50"
          placeholder="משפטים קצרים עם פיסוק טבעי"
        />
      </label>

      <div className="flex flex-wrap items-center gap-2">
        <label className="text-sm">
          מהירות הדוגמה
          <select
            value={rate}
            onChange={(event) =>
              onRateChange(Number(event.target.value))
            }
            disabled={disabled}
            className="ms-2 min-h-11 rounded-lg border bg-background px-2"
            dir="ltr"
          >
            {SPEECH_RATES.map((option) => (
              <option key={option} value={option}>
                {option.toFixed(option === 1.15 ? 2 : 1)}x
              </option>
            ))}
          </select>
        </label>

        <button
          type="button"
          disabled={!available || !value.trim()}
          onClick={playing ? stop : preview}
          className="min-h-11 rounded-lg border px-3 text-sm disabled:opacity-50"
        >
          {playing ? "עצור דוגמה" : "האזן לדוגמה"}
        </button>

        <button
          type="button"
          disabled={disabled || !value.trim()}
          onClick={() => onChange(normalizeNarration(value))}
          className="min-h-11 rounded-lg border px-3 text-sm disabled:opacity-50"
        >
          החל פיסוק ומספרים
        </button>
      </div>

      <p
        className={
          "text-xs " +
          (fit.tooLong
            ? "text-destructive"
            : "text-muted-foreground")
        }
        role={fit.tooLong ? "alert" : undefined}
      >
        {fit.words} מילים · הערכת קריאה בקצב רגיל:{" "}
        {fit.seconds.toFixed(1)} שניות
        {duration ? " מתוך " + duration + " שניות" : ""}.
        {fit.tooLong &&
          " הטקסט ארוך לסצנה. קצר אותו או הגדל את משך הסרטון."}
      </p>

      <p className="text-xs text-muted-foreground">
        קצב בסיס: 2.35 מילים לשנייה. דוגמה ב־{rate}x:
        כ־{previewFit.seconds.toFixed(1)} שניות. זו הערכה בלבד.
      </p>

      <p className="text-xs text-muted-foreground">
        הדוגמה משתמשת בקול הדפדפן ואינה כרוכה ברינדור וידאו.
        היא אינה זהה לקול הסופי. המהירות וההפסקות המדויקות
        בסרט הסופי נקבעות בשרת, שטרם עודכן.
      </p>

      <details className="text-xs text-muted-foreground">
        <summary className="cursor-pointer">
          הטקסט המנורמל שיישלח לקריינות
        </summary>

        <p className="mt-1 whitespace-pre-wrap">
          {fit.text || "אין טקסט"}
        </p>

        <p className="mt-1">
          מספרים מבודדים מומרים למילים. בדוק שמות, מין דקדוקי,
          תאריכים, שעות ומספרי טלפון ותקן ידנית לפי הצורך.
        </p>
      </details>
    </div>
  );
}
