/** Mock data for the "מחשב וירטואלי" screen (used only in mock mode). */
export const mockComputerBots = [
  { id: "mock-tester", name: "בודק אתרים (דמו)" },
  { id: "mock-researcher", name: "חוקר (דמו)" },
];

export const mockComputerReplies = [
  "קיבלתי. פותח את הדפדפן ומתחיל לעבוד על המשימה.",
  "נכנסתי לאתר, סורק את העמוד הראשי.",
  "סיימתי. (זו תשובת דמו — במצב Mock לא נשלחת בקשה לשרת.)",
];

/** Demo autopilot run: each step moves the cursor (x,y as 0..1) and describes the action. */
export const mockAutopilotSteps = [
  { x: 0.5, y: 0.03, a: "מקליד כתובת בשורת הכתובת" },
  { x: 0.5, y: 0.4, a: "סורק את העמוד ומחפש את האזור הרלוונטי" },
  { x: 0.3, y: 0.55, a: "לוחץ על הכפתור המתאים" },
  { x: 0.6, y: 0.7, a: "ממלא שדה בטופס" },
  { x: 0.5, y: 0.85, a: "גולל למטה ובודק את התוצאה" },
];
