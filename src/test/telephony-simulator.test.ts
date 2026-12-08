import { describe, expect, it } from 'vitest';
import { simulatedMayaReply } from '@/lib/telephonySimulator';
import { DEFAULT_QUICK_WHISPERS } from '@/lib/telephonyWhispers';

describe('call simulator whisper replies', () => {
  it('weaves each default whisper into Maya reply', () => {
    const [half, tomorrow, dismiss] = DEFAULT_QUICK_WHISPERS.map((w) => simulatedMayaReply(w.text));
    expect(half).toContain('חצי שעה');
    expect(tomorrow).toContain('מחר בבוקר');
    expect(dismiss).toContain('לא נוכל');
  });
  it('uses a custom whisper text', () => {
    expect(simulatedMayaReply('🎯 תבדקי מה התקציב שלו')).toContain('תבדקי מה התקציב שלו');
  });
});
