import type { HermesList } from "@/lib/hermesLists";

export const DAILY_HABITS = [
  { id: "exercise", label: "אימון" },
  { id: "water", label: "שתיית מים" },
  { id: "reading", label: "קריאה" },
  { id: "vitamins", label: "ויטמינים" },
] as const;

export type DailyChecks = { day: string; checked: string[] };

export function dailyKey(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(now);
}

export function currentChecks(state: DailyChecks, now = new Date()): DailyChecks {
  const day = dailyKey(now);
  return state.day === day ? state : { day, checked: [] };
}

export function toggleDailyHabit(state: DailyChecks, id: string, now = new Date()): DailyChecks {
  const current = currentChecks(state, now);
  if (!DAILY_HABITS.some((habit) => habit.id === id)) return current;
  return { ...current, checked: current.checked.includes(id)
    ? current.checked.filter((value) => value !== id) : [...current.checked, id] };
}

export function dailySummary(mode: "morning" | "evening", lists: HermesList[], state: DailyChecks): string {
  const open = lists.flatMap((list) => list.items.filter((item) => !item.done).map((item) => `${item.text} (${list.name})`));
  const done = lists.flatMap((list) => list.items.filter((item) => item.done));
  const habits = DAILY_HABITS.filter((habit) => state.checked.includes(habit.id));
  const remaining = DAILY_HABITS.filter((habit) => !state.checked.includes(habit.id));
  const firstTask = lists.find((list) => list.id === "tasks")?.items.find((item) => !item.done)?.text ?? open[0];
  return [
    mode === "morning" ? "בוקר טוב! הנה תמונת המצב שלך." : "בוא נסגור את היום בנחת.",
    open.length ? `ברשימות יש ${open.length} פריטים פתוחים: ${open.slice(0, 5).join("; ")}${open.length > 5 ? "; ועוד בהמשך הרשימות" : ""}.` : "אין כרגע פריטים פתוחים ברשימות.",
    mode === "morning" ? (firstTask ? `אפשר להתחיל ב־${firstTask}.` : "אפשר לבחור דבר אחד שחשוב לך היום.")
      : `ברשימות מסומנים ${done.length} פריטים שהושלמו; אין כאן תאריך ביצוע שלהם.`,
    habits.length ? `בהרגלים להיום סימנת: ${habits.map((habit) => habit.label).join(", ")}.` : "עדיין לא סומנו הרגלים להיום.",
    remaining.length ? `נותרו לסימון: ${remaining.map((habit) => habit.label).join(", ")}.` : "כל ארבעת ההרגלים מסומנים להיום.",
    mode === "evening" && open.length ? "אפשר לבחור אילו משימות להשאיר למחר. הן נשארות פתוחות, ללא שינוי אוטומטי." : "",
    "התדריך אינו כולל תזכורות מתוזמנות, כי הן לא נטענות כאן.",
  ].filter(Boolean).join("\n\n");
}