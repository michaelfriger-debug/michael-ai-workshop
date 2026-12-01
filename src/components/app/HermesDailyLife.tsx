import { useEffect, useState } from "react";
import { ListChecks, Moon, Sun, Target, Volume2, Square } from "lucide-react";
import { Btn } from "@/components/app/ui";
import { HermesLists } from "@/components/app/HermesLists";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useHermesLists } from "@/lib/hermesLists";
import { DAILY_HABITS, currentChecks, dailyKey, dailySummary, toggleDailyHabit } from "@/lib/hermesDailyLife";
import { canSpeak, speak, stopSpeaking } from "@/lib/voice";

type Panel = "summary" | "habits" | "lists" | null;

// One row of small chips under the chat header. Each chip opens its content in a bottom sheet,
// so the chat keeps the full height of the screen. Same data and actions as before.
export function HermesDailyLife() {
  const lists = useHermesLists();
  const [checks, setChecks] = useState(() => ({ day: dailyKey(), checked: [] as string[] }));
  const [panel, setPanel] = useState<Panel>(null);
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
    setPanel("summary");
    read(text);
  };
  const close = () => { if (panel === "summary") stop(); setPanel(null); };
  const tasks = lists.find((l) => l.id === "tasks");
  const openCount = (tasks ? [tasks] : lists).reduce((n, l) => n + l.items.filter((i) => !i.done).length, 0);
  const chip = "flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-border px-3 text-sm hover:bg-accent";

  return (
    <>
      <nav aria-label="שגרת היום" className="flex shrink-0 gap-2 overflow-x-auto border-b border-border bg-background px-3 py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <button type="button" className={chip} onClick={() => brief("morning")}><Sun className="size-4 text-send" />תדריך בוקר</button>
        <button type="button" className={chip} onClick={() => setPanel("lists")} aria-haspopup="dialog"><ListChecks className="size-4" />משימות · <span dir="ltr">{openCount}</span></button>
        <button type="button" className={chip} onClick={() => setPanel("habits")} aria-haspopup="dialog"><Target className="size-4 text-success" />הרגלים <span className="text-muted-foreground" dir="ltr">{checks.checked.length}/4</span></button>
        <button type="button" className={chip} onClick={() => brief("evening")}><Moon className="size-4" />סיכום יום</button>
      </nav>
      <Sheet open={panel !== null} onOpenChange={(o) => { if (!o) close(); }}>
        <SheetContent side="bottom" dir="rtl" className="max-h-[80dvh] overflow-y-auto rounded-t-2xl px-4 pt-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          {panel === "summary" && summary && <>
            <SheetHeader className="pr-10 text-start">
              <SheetTitle>{summary.mode === "morning" ? "הבוקר שלך" : "סגירת היום שלך"}</SheetTitle>
              <SheetDescription className="sr-only">סיכום יומי</SheetDescription>
            </SheetHeader>
            <div role="status" className="mt-3 whitespace-pre-line break-words text-sm leading-relaxed">{summary.text}</div>
            {audioAvailable
              ? <Btn variant="outline" className="mt-4 w-full" onClick={() => speaking ? stop() : read(summary.text)}>
                  {speaking ? <><Square className="size-4" />עצור הקראה</> : <><Volume2 className="size-4" />הקרא סיכום</>}
                </Btn>
              : <p className="mt-2 text-xs text-muted-foreground">הקראה קולית אינה זמינה בדפדפן הזה.</p>}
          </>}
          {panel === "habits" && <>
            <SheetHeader className="pr-10 text-start">
              <SheetTitle>הרגלים להיום</SheetTitle>
              <SheetDescription>סימונים זמניים להיום · ללא שמירה ורצף ימים</SheetDescription>
            </SheetHeader>
            <div className="mt-3 grid grid-cols-2 gap-x-3">
              {DAILY_HABITS.map((habit) => <label key={habit.id} className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
                <input type="checkbox" checked={checks.checked.includes(habit.id)} onChange={() => setChecks((state) => toggleDailyHabit(state, habit.id))} className="size-5 accent-primary" />
                {habit.label}
              </label>)}
            </div>
          </>}
          {panel === "lists" && <>
            <SheetHeader className="pr-10 text-start">
              <SheetTitle>משימות ורשימות</SheetTitle>
              <SheetDescription className="sr-only">רשימות ומשימות של Hermes</SheetDescription>
            </SheetHeader>
            <div className="-mx-3 mt-2"><HermesLists /></div>
          </>}
        </SheetContent>
      </Sheet>
    </>
  );
}
