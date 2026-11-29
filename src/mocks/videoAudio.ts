export const audioTools = [
  { id: "lip", label: "סנכרון שפתיים" },
  { id: "clone", label: "שיבוט קול" },
  { id: "music", label: "מוזיקה מקורית" },
  { id: "beat", label: "עריכה לפי קצב" },
  { id: "sfx", label: "אפקטי קול" },
  { id: "denoise", label: "ניקוי רעשים" },
] as const;

export const audioMoods = [
  { id: "cinematic", label: "קולנועית" },
  { id: "calm", label: "רגועה" },
  { id: "energetic", label: "אנרגטית" },
  { id: "suspense", label: "מתח" },
];

export const audioDemo = {
  label: "נתוני דוגמה קבועים — לא ניתוח או עיבוד של הקבצים שלך",
  beats: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6, 6.5, 7, 7.5, 8],
  effects: [
    { time: 1.5, label: "צעדים" },
    { time: 4, label: "רוח" },
    { time: 6.5, label: "צלצול טלפון" },
  ],
};