// Fixed practice script for the browser-only Maya call simulator. Not real call data.
export interface SimLine { speaker: 'caller' | 'maya'; text: string }

export const SIM_CALLER = { name: 'רון כהן', topic: 'מתעניין בהטמעת מערכת AI' };

export const SIM_SCRIPT: SimLine[] = [
  { speaker: 'maya', text: 'שלום, הגעתם למשרד של מיכאל, מדברת מאיה. במה אפשר לעזור?' },
  { speaker: 'caller', text: 'היי, אני רון. רציתי לדבר עם מיכאל לגבי הטמעת מערכת AI בעסק שלי.' },
  { speaker: 'maya', text: 'נעים מאוד רון. מיכאל כרגע בפגישה. אפשר לשאול על איזה סוג פרויקט מדובר?' },
  { speaker: 'caller', text: 'אנחנו רוצים בוט שעונה ללקוחות בוואטסאפ ובטלפון. מתי הוא מתפנה?' },
  { speaker: 'maya', text: 'אני בודקת את הלו״ז שלו, רגע אחד בבקשה.' },
  { speaker: 'caller', text: 'בסדר, אני מחכה.' },
];

export const SIM_WHISPER_REPLIES: { match: string; reply: string }[] = [
  { match: 'חצי שעה', reply: 'רון, קיבלתי הרגע עדכון ממיכאל – הוא מתפנה בעוד חצי שעה ויחזור אליך ישירות למספר הזה.' },
  { match: 'למחר בבוקר', reply: 'רון, בוא נקבע שיחה מסודרת עם מיכאל למחר בבוקר. מתאים לך בעשר?' },
  { match: 'נפנפי', reply: 'תודה רבה על הפנייה רון. כרגע לוח הזמנים מלא ולא נוכל לקחת פרויקטים חדשים, נשמח לשמור על קשר בעתיד.' },
];

export const SIM_CALLER_ACK = 'אוקיי, תודה רבה מאיה.';
