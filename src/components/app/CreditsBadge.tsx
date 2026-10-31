import { useCallback, useEffect, useState } from "react";
import { getCredits, type Credits } from "@/lib/api";

const REFRESH_MS = 5 * 60 * 1000;

/** Loads OpenRouter credits on mount and every 5 minutes. */
export function useCredits() {
  const [data, setData] = useState<Credits | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setData(await getCredits());
      setError(false);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const t = setInterval(() => { void refresh(); }, REFRESH_MS);
    return () => clearInterval(t);
  }, [refresh]);

  return { data, error, loading, refresh };
}

export const fmtUsd = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `$${v.toFixed(2)}`);

/** Normal; amber below $5; red below $1. */
export function creditsColor(v: number | null | undefined): string {
  if (v === null || v === undefined) return "text-muted-foreground";
  if (v < 1) return "text-red-600 dark:text-red-400";
  if (v < 5) return "text-amber-600 dark:text-amber-400";
  return "text-muted-foreground";
}

/** Small sidebar label: "$8.33 נותרו". Hidden on error. */
export function CreditsBadge({ className = "" }: { className?: string }) {
  const { data, error } = useCredits();
  if (error || !data || data.remaining === null) return null;
  return (
    <span className={`text-xs ${creditsColor(data.remaining)} ${className}`} title="יתרת OpenRouter">
      <bdi dir="ltr">{fmtUsd(data.remaining)}</bdi> נותרו
    </span>
  );
}
