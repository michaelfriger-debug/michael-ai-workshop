import { useEffect, useState } from "react";

// בדיקת אתר — runs the server's read-only browser-check (/api/site-check). No AI, no cost. Owner only (server enforced).
type Finding = { severity: "error" | "warn" | "info"; profile: string; code: string; text: string; count: number };
type Profile = {
  name: "desktop" | "mobile"; status: number; title: string; final_url: string; requests: number;
  timing: { ttfb_ms?: number; load_ms?: number } | null; js_errors: number; shot: string | null;
};
type Report = {
  ok: boolean; error?: string | null; message?: string | null; url?: string; duration_ms?: number;
  summary?: { errors: number; warnings: number; info: number } | null; findings?: Finding[]; profiles?: Profile[]; truncated?: boolean;
};

const ERR: Record<string, string> = {
  auth: "אין הרשאה", origin: "אין הרשאה", busy: "בדיקה אחרת רצה כרגע, נסה שוב בעוד רגע",
  site_not_allowed: "האתר לא ברשימה המאושרת", bad_path: "נתיב לא תקין (חייב להתחיל ב-/)",
  not_installed: "הכלי לא מותקן בשרת", tool_failed: "הבדיקה נכשלה", site_check_unavailable: "השירות לא זמין",
};
const ICON = { error: "🔴", warn: "🟡", info: "🔵" } as const;
const ORDER = { error: 0, warn: 1, info: 2 } as const;

export default function SiteCheck() {
  const [sites, setSites] = useState<string[]>([]);
  const [site, setSite] = useState("");
  const [path, setPath] = useState("/");
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const [report, setReport] = useState<Report | null>(null);
  const [liveFrame, setLiveFrame] = useState<string | null>(null);

  useEffect(() => {
    if (!running) { setLiveFrame(null); return; }
    let stopped = false;
    const id = setInterval(() => {
      fetch("/api/site-check/live", { credentials: "same-origin" })
        .then((r) => r.json().then((j) => ({ ok: r.ok, j })))
        .then(({ ok, j }) => {
          if (stopped) return;
          if (ok && j.active === true && j.seq != null) setLiveFrame(`/api/site-check/live/frame?seq=${encodeURIComponent(String(j.seq))}`);
          else setLiveFrame(null);
        })
        .catch(() => {});
    }, 700);
    return () => { stopped = true; clearInterval(id); };
  }, [running]);

  useEffect(() => {
    fetch("/api/site-check/sites", { credentials: "same-origin" })
      .then((r) => r.json().then((j) => ({ ok: r.ok, j })))
      .then(({ ok, j }) => {
        if (!ok) return setError(ERR[j.error] || "שגיאה בטעינה");
        setSites(j.sites || []); setSite((j.sites || [])[0] || "");
      })
      .catch(() => setError("השירות לא זמין"));
  }, []);

  async function run() {
    setError("");
    if (!site) return setError("בחר אתר");
    if (!path.startsWith("/")) return setError(ERR["bad_path"] || "נתיב לא תקין (חייב להתחיל ב-/)");
    setRunning(true); setReport(null);
    try {
      const r = await fetch("/api/site-check/run", {
        method: "POST", credentials: "same-origin",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ site, path }),
      });
      const j = await r.json();
      if (!r.ok) setError(ERR[j.error] || "הבדיקה נכשלה");
      else setReport(j);
    } catch { setError("השירות לא זמין"); }
    setRunning(false);
  }

  const s = report?.summary;
  const findings = [...(report?.findings || [])].sort((a, b) => ORDER[a.severity] - ORDER[b.severity]);

  return (
    <div dir="rtl" className="mx-auto max-w-3xl p-4 space-y-4">
      <h1 className="text-xl font-medium">בדיקת אתר</h1>

      <div className="rounded-xl border p-4 space-y-3">
        <div className="grid grid-cols-2 gap-2">
          <select className="h-10 rounded-md border bg-background px-2" value={site} onChange={(e) => setSite(e.target.value)} disabled={running}>
            {sites.map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
          <input className="h-10 rounded-md border bg-background px-2" dir="ltr" value={path} maxLength={200}
            onChange={(e) => setPath(e.target.value)} placeholder="/" disabled={running} />
        </div>
        <button className="h-10 w-full rounded-md bg-primary text-primary-foreground disabled:opacity-60" onClick={run} disabled={running || !site}>
          {running ? "בודק… (עד כ-2 דקות)" : "בדוק"}
        </button>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <p className="text-xs text-muted-foreground">קריאה בלבד · דפדפן נפרד · בלי AI ובלי עלות · מחשב וטלפון</p>
      </div>

      {running && liveFrame && (
        <div className="rounded-xl border p-2">
          <p className="mb-1 text-xs text-muted-foreground">תצוגה חיה</p>
          <img src={liveFrame} alt="תצוגה חיה של הדף" className="w-full rounded-md border" />
        </div>
      )}

      {report && (
        <>
          {s && (
            <div className="grid grid-cols-3 gap-2 text-center text-sm">
              <div className="rounded-md bg-red-500/10 p-2 text-red-600">{s.errors} שגיאות</div>
              <div className="rounded-md bg-yellow-500/10 p-2 text-yellow-700">{s.warnings} אזהרות</div>
              <div className="rounded-md bg-muted p-2 text-muted-foreground">{s.info} הערות</div>
            </div>
          )}
          {!report.ok && report.message && <p className="text-sm text-destructive">הבדיקה לא הושלמה: {report.message}</p>}

          <div className="rounded-xl border p-4 text-sm space-y-1">
            {findings.length === 0 && <p>לא נמצאו בעיות במה שנבדק.</p>}
            {findings.map((f, i) => (
              <p key={i} className={f.severity === "info" ? "text-muted-foreground" : ""}>
                {ICON[f.severity]} [{f.profile === "desktop" ? "מחשב" : f.profile === "mobile" ? "טלפון" : f.profile}] {f.text}{f.count > 1 ? ` (×${f.count})` : ""}
              </p>
            ))}
            {report.truncated && <p className="text-xs text-muted-foreground">הרשימה קוצרה</p>}
          </div>

          <div className="grid grid-cols-3 gap-3">
            {(report.profiles || []).map((p) => (
              <div key={p.name} className={p.name === "desktop" ? "col-span-2" : "col-span-1"}>
                {p.shot ? (
                  <a href={p.shot} target="_blank" rel="noreferrer">
                    <img src={p.shot} alt={p.name === "desktop" ? "צילום מחשב" : "צילום טלפון"} className="w-full rounded-md border" loading="lazy" />
                  </a>
                ) : <div className="flex h-32 items-center justify-center rounded-md border text-xs text-muted-foreground">אין צילום</div>}
                <p className="mt-1 text-xs text-muted-foreground">
                  {p.name === "desktop" ? "מחשב" : "טלפון"} · {p.status || "—"}
                  {p.timing?.load_ms ? ` · ${(p.timing.load_ms / 1000).toFixed(1)}s` : ""} · {p.requests} בקשות
                </p>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
