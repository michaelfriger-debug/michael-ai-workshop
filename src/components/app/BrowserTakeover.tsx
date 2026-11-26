import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { Check, ExternalLink, Maximize2, Minimize2, Monitor, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { isMockMode } from "@/lib/api";
import { fullUrl, LIVE_PATHS, type LiveAgent } from "@/lib/liveBrowser";
import { cn } from "@/lib/utils";

type Request = { agent: LiveAgent; onContinue?: () => void };
const TakeoverContext = createContext<{ open: (agent: LiveAgent, onContinue?: () => void) => void }>({ open: () => {} });
export const useBrowserTakeover = () => useContext(TakeoverContext);

/** UI-only takeover: no credential collection, screen scraping, or implied server pause. */
export function BrowserTakeoverProvider({ children }: { children: ReactNode }) {
  const [request, setRequest] = useState<Request | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [mock, setMock] = useState(true);
  useEffect(() => { setMock(isMockMode()); }, []);
  const open = useCallback((agent: LiveAgent, onContinue?: () => void) => {
    setExpanded(false);
    setRequest({ agent, ...(onContinue ? { onContinue } : {}) });
  }, []);
  const close = () => { setRequest(null); setExpanded(false); };
  const name = request?.agent === "hermes" ? "Hermes" : "OpenClaw";
  const url = request ? fullUrl(LIVE_PATHS[request.agent]) : "";

  return (
    <TakeoverContext.Provider value={{ open }}>
      {children}
      <Dialog open={request !== null} onOpenChange={(value) => { if (!value) close(); }}>
        <DialogContent dir="rtl" className={cn(
          "flex h-[88dvh] max-h-[88dvh] w-[calc(100%_-_1rem)] max-w-6xl flex-col gap-0 overflow-hidden rounded-lg p-0 [&>button]:hidden",
          expanded && "h-dvh max-h-dvh w-full max-w-none rounded-none sm:rounded-none",
        )} onInteractOutside={(event) => event.preventDefault()}>
          <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2">
            <Monitor className="size-5 shrink-0 text-muted-foreground" />
            <DialogTitle className="min-w-0 flex-1 text-base leading-normal tracking-normal">השתלטות על הדפדפן · <bdi>{name}</bdi></DialogTitle>
            <Button variant="ghost" size="icon" className="size-11 shrink-0" aria-label={expanded ? "הקטן חלונית" : "הגדל חלונית"} title={expanded ? "הקטן חלונית" : "הגדל חלונית"} onClick={() => setExpanded((value) => !value)}>
              {expanded ? <Minimize2 /> : <Maximize2 />}
            </Button>
            <Button variant="ghost" size="icon" className="size-11 shrink-0" aria-label="סגור חלונית השתלטות" title="סגור" onClick={close}><X /></Button>
          </div>
          <DialogDescription className="shrink-0 border-b border-border bg-muted px-4 py-3 text-start text-sm">
            אין עצירה אוטומטית של הסוכן או הסתרת המסך ממנו. לפני הזנת פרטים רגישים ודא שהסוכן עצר; אין לשלוח סיסמאות או אשראי בצ׳אט.
          </DialogDescription>
          <div className="relative min-h-0 flex-1 bg-background">
            {mock ? (
              <div role="status" className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-muted-foreground">
                <Monitor className="size-10" />
                <p>הדפדפן החי של {name} זמין רק באתר המחובר ל־VPS, לא במצב הדגמה.</p>
              </div>
            ) : request ? (
              <iframe key={request.agent} src={url} title={`שליטה בדפדפן של ${name}`} className="absolute inset-0 size-full border-0" allow="fullscreen" />
            ) : null}
          </div>
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border px-3 py-2">
            {!mock && <Button asChild variant="outline" className="min-h-11"><a href={url} target="_blank" rel="noopener noreferrer"><ExternalLink />פתח בטאב נפרד</a></Button>}
            <Button className="ms-auto min-h-11" onClick={() => {
              const onContinue = request?.onContinue;
              close();
              onContinue?.();
            }}><Check />{request?.onContinue ? "סיימתי, חזרה לצ׳אט" : "סיימתי"}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </TakeoverContext.Provider>
  );
}