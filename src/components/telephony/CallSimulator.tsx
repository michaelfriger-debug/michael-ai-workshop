import { useEffect, useRef, useState } from 'react';
import { PhoneCall, PhoneOff, Send, UserRound } from 'lucide-react';
import { Btn, inputCls } from '@/components/app/ui';
import type { QuickWhisper } from '@/lib/telephonyWhispers';
import { simulatedMayaReply } from '@/lib/telephonySimulator';
import { SIM_CALLER, SIM_CALLER_ACK, SIM_SCRIPT, type SimLine } from '@/mocks/telephonySimulator';

type Line = SimLine | { speaker: 'owner' | 'system'; text: string };
type Phase = 'idle' | 'live' | 'owner' | 'ended';
const LABEL = { caller: SIM_CALLER.name, maya: 'מאיה', owner: 'אתה', system: '' } as const;

export function CallSimulator({ whispers }: { whispers: QuickWhisper[] }) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [lines, setLines] = useState<Line[]>([]);
  const [queue, setQueue] = useState<Line[]>([]);
  const [draft, setDraft] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (phase !== 'live' || queue.length === 0) return;
    timer.current = setTimeout(() => {
      const [next, ...rest] = queue;
      if (next) setLines((l) => [...l, next]);
      setQueue(rest);
    }, 1200);
    return () => clearTimeout(timer.current);
  }, [phase, queue]);

  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }); }, [lines]);

  const start = () => { setLines([]); setQueue([...SIM_SCRIPT]); setPhase('live'); };
  const whisper = (text: string) => {
    if (!text.trim() || phase !== 'live') return;
    setLines((l) => [...l, { speaker: 'system', text: `לחישה נשלחה למאיה: ${text.trim()}` }]);
    setQueue([{ speaker: 'maya', text: simulatedMayaReply(text) }, { speaker: 'caller', text: SIM_CALLER_ACK }]);
    setDraft('');
  };
  const bargeIn = () => {
    setQueue([]);
    setLines((l) => [...l, { speaker: 'system', text: 'השתלטת על השיחה – מאיה השתתקה' }]);
    setPhase('owner');
  };
  const say = () => {
    if (!draft.trim()) return;
    setLines((l) => [...l, { speaker: 'owner', text: draft.trim() }]);
    setDraft('');
  };
  const hangUp = () => { setQueue([]); setPhase('ended'); };
  const active = phase === 'live' || phase === 'owner';

  return (
    <section aria-label="סימולטור שיחה חיה" className="space-y-4 rounded-xl border border-border bg-card p-4">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
        <div className="min-w-0">
          <h2 className="font-bold">סימולטור שיחה חיה</h2>
          <p className="mt-1 text-sm text-muted-foreground">תרגול בדפדפן בלבד – שיחה מדומה, לא מתקשר אמיתי ולא נשלח דבר לשרת.</p>
        </div>
        {active
          ? <Btn variant="ghost" onClick={hangUp}><PhoneOff className="size-4" aria-hidden />נתק</Btn>
          : <Btn onClick={start}><PhoneCall className="size-4" aria-hidden />{phase === 'ended' ? 'הפעל שוב' : 'הפעל שיחת הדמיה'}</Btn>}
      </div>
      {phase !== 'idle' && (
        <>
          <p className="text-sm font-medium" data-testid="sim-status">
            {phase === 'live' && `שיחה פעילה: ${SIM_CALLER.name} – ${SIM_CALLER.topic}`}
            {phase === 'owner' && 'אתה בשיחה ישירה עם המתקשר'}
            {phase === 'ended' && 'השיחה הסתיימה'}
          </p>
          <div aria-live="polite" aria-label="תמלול" className="max-h-80 space-y-2 overflow-y-auto rounded-lg bg-muted p-3">
            {lines.map((line, i) => line.speaker === 'system'
              ? <p key={i} className="text-center text-xs text-muted-foreground">{line.text}</p>
              : (
                <div key={i} className={`max-w-[85%] rounded-lg p-2 text-sm ${line.speaker === 'caller' ? 'bg-background' : 'ms-auto bg-primary text-primary-foreground'}`}>
                  <span className="block text-xs font-bold opacity-80">{LABEL[line.speaker]}</span>{line.text}
                </div>
              ))}
            <div ref={end} />
          </div>
        </>
      )}
      {phase === 'live' && (
        <div className="space-y-2">
          <p className="text-sm font-medium">לחש למאיה</p>
          <div className="flex flex-wrap gap-2">
            {whispers.map((w) => <Btn key={w.id} variant="ghost" className="whitespace-normal text-start" onClick={() => whisper(w.text)}>{w.text}</Btn>)}
          </div>
          <form className="grid grid-cols-[minmax(0,1fr)_auto] gap-2" onSubmit={(e) => { e.preventDefault(); whisper(draft); }}>
            <input aria-label="לחישה חופשית בהדמיה" placeholder="הקלד לחישה למאיה" value={draft} onChange={(e) => setDraft(e.target.value)} className={inputCls} />
            <Btn type="submit" disabled={!draft.trim()}><Send className="size-4" aria-hidden />לחש</Btn>
          </form>
          <Btn className="w-full" onClick={bargeIn}><UserRound className="size-4" aria-hidden />השתלט על השיחה</Btn>
        </div>
      )}
      {phase === 'owner' && (
        <form className="grid grid-cols-[minmax(0,1fr)_auto] gap-2" onSubmit={(e) => { e.preventDefault(); say(); }}>
          <input aria-label="מה אתה אומר למתקשר" placeholder="מה אתה אומר למתקשר" value={draft} onChange={(e) => setDraft(e.target.value)} className={inputCls} />
          <Btn type="submit" disabled={!draft.trim()}>אמור</Btn>
        </form>
      )}
    </section>
  );
}
