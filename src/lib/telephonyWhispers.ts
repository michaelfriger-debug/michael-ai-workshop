export interface QuickWhisper { id: number; text: string }

// Owner-chosen defaults, not simulated call data.
export const DEFAULT_QUICK_WHISPERS: QuickWhisper[] = [
  { id: 1, text: '⏰ אני חוזר אליו עוד חצי שעה' },
  { id: 2, text: '📅 תקבעי איתו למחר בבוקר' },
  { id: 3, text: '🛑 נפנפי אותו בנימוס' },
];

export function addQuickWhisper(list: QuickWhisper[], text: string): QuickWhisper[] {
  const trimmed = text.trim();
  if (!trimmed) return list;
  return [...list, { id: Math.max(0, ...list.map((item) => item.id)) + 1, text: trimmed }];
}

export function removeQuickWhisper(list: QuickWhisper[], id: number): QuickWhisper[] {
  return list.filter((item) => item.id !== id);
}