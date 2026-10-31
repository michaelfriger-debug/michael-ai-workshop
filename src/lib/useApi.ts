import { useEffect, useState } from "react";

/** Client-side load (after hydration, so the hostname check for mock mode is correct). */
export function useApi<T>(fn: () => Promise<T>, deps: unknown[], initial: T): T {
  const [v, setV] = useState<T>(initial);
  useEffect(() => {
    let alive = true;
    fn().then((r) => { if (alive) setV(r); }).catch(() => {});
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return v;
}
