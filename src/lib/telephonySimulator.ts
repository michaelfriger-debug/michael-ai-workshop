import { SIM_WHISPER_REPLIES } from '@/mocks/telephonySimulator';

/** Maya's simulated reply that weaves the owner's whisper into the call. */
export function simulatedMayaReply(whisper: string): string {
  const text = whisper.trim();
  const known = SIM_WHISPER_REPLIES.find((item) => text.includes(item.match));
  if (known) return known.reply;
  const clean = text.replace(/^[^\p{L}\p{N}]+/u, '');
  return `רון, קיבלתי הנחיה ממיכאל: ${clean}`;
}
