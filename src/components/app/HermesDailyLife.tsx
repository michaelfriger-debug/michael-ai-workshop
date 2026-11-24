import { useEffect, useState } from "react";
import { ChevronDown, ChevronUp, Moon, Sun, Target, Volume2, Square, X } from "lucide-react";
import { Btn } from "@/components/app/ui";
import { useHermesLists } from "@/lib/hermesLists";
import { DAILY_HABITS, currentChecks, dailyKey, dailySummary, toggleDailyHabit } from "@/lib/hermesDailyLife";
import { canSpeak, speak, stopSpeaking } from "@/lib/voice";

export function HermesDailyLife() {
  const lists = useHermesLists();
  const [checks, setChecks] = useState(() => ({ day: dailyKey(), checked: [] as string[] }));
  const [expanded, setExpanded] = useState(false);
  const [summary, setSummary] = useState<{ mode: "morning" | "evening"; text: string } | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const [audioAvailable, setAudioAvailable] = useState(false);

  useEffect(() => {
    setAudioAvailable(canSpeak());
    const reset = () => setChecks((state) => currentChecks(state));
    const timer = window.setInterval(reset, 1000);
    window.addEventListener("focus", reset);
    document.addEventListener("visibilitychange", reset);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", reset);
      document.removeEventListener("visibilitychange", reset);
      stopSpeaking();
    };
  }, []);

  const read = (text: string) => {
    if (!canSpeak()) return;
    setSpeaking(true);
    speak(text, () => setSpeaking(false));
  };
  const stop = () => { stopSpeaking(); setSpeaking(false); };
  const brief = (mode: "morning" | "evening") => {
    const today = currentChecks(checks);
    setChecks(today);
    const text = dailySummary(mode, lists, today);
    setSummary({ mode, text });
    read(text);
  };

  return (
    <section aria-label="שגרת היום" className="shrink-0 border-b border-border bg-background px-3 py-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <Btn onClick={() => brief("morning")} variant="ghost" className="rounded-lg px-2.5"><Sun className="size-4 text-send" />תדריך בוקר</Btn>
        <Btn onClick={() => brief("evening")} variant="ghost" className="rounded-lg px-2.5"><Moon className="size-4" />סיכום יום</Btn>
        <Btn onClick={() => setExpanded((value) => !value)} aria-expanded={expanded} aria-controls="hermes-habits" variant="ghost" className="rounded-lg px-2.5">
          <Target className="size-4 text-success" />הרגלים <span className="text-muted-foreground" dir="ltr">{checks.checked.length}/4</span>
          {expanded ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
        </Btn>
      </div>
      {expanded && <div id="hermes-habits" className="pt-2">
        <div className="grid grid-cols-2 gap-x-3 sm:grid-cols-4">
          {DAILY_HABITS.map((habit) => <label key={habit.id} className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
            <input type="checkbox" checked={checks.checked.includes(habit.id)} onChange={() => setChecks((state) => toggleDailyHabit(state, habit.id))} className="size-5 accent-primary" />
            {habit.label}
          </label>)}
        </div>
        <p className="mt-1 text-xs text-muted-foreground">סימונים זמניים להיום · ללא שמירה ורצף ימים</p>
      </div>}
      {summary && <div className="mt-2 border-t border-border pt-2">
        <div className="flex items-center gap-2">
          <h2 className="flex-1 text-sm font-medium">{summary.mode === "morning" ? "הבוקר שלך" : "סגירת היום שלך"}</h2>
          {audioAvailable && <Btn variant="ghost" className="size-11 rounded-lg p-0" title={speaking ? "עצור הקראה" : "הקרא סיכום"} aria-label={speaking ? "עצור הקראה" : "הקרא סיכום"} onClick={() => speaking ? stop() : read(summary.text)}>
            {speaking ? <Square className="size-4" /> : <Volume2 className="size-4" />}
          </Btn>}
          <Btn variant="ghost" className="size-11 rounded-lg p-0" aria-label="סגור סיכום" onClick={() => { stop(); setSummary(null); }}><X className="size-4" /></Btn>
        </div>
        <div role="status" className="max-h-36 overflow-y-auto whitespace-pre-line break-words text-sm leading-relaxed">{summary.text}</div>
        {!audioAvailable && <p className="mt-1 text-xs text-muted-foreground">הקראה קולית אינה זמינה בדפדפן הזה.</p>}
      </div>}
    </section>
  );
}