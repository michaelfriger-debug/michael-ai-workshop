export interface ChatSyncOptions<T> {
  fetch: () => Promise<T>;
  onData: (value: T) => void;
  onPending: (text: string | null) => void;
}

export interface ChatSync {
  refresh: () => Promise<boolean>;
  send: (text: string, post: () => Promise<unknown>) => Promise<void>;
}

/**
 * מונע הודעה שנעלמת זמנית בצ'אט עם סקר:
 * 1. רק תשובת הבקשה האחרונה נחשבת, ותשובה ישנה שמגיעה באיחור נזרקת.
 * 2. ההודעה מוצגת מיד כממתינה, ומוסרת רק כשמגיעים נתונים אחרי אישור השרת.
 */
export function createChatSync<T>(o: ChatSyncOptions<T>): ChatSync {
  let seq = 0;
  let confirmed = false;

  async function refresh(): Promise<boolean> {
    const mine = ++seq;
    let value: T;
    try { value = await o.fetch(); } catch { return false; }
    if (mine !== seq) return false;
    o.onData(value);
    if (confirmed) { confirmed = false; o.onPending(null); }
    return true;
  }

  async function send(text: string, post: () => Promise<unknown>): Promise<void> {
    o.onPending(text);
    try { await post(); } catch (e) { o.onPending(null); throw e; }
    confirmed = true;
    await refresh();
  }

  return { refresh, send };
}
