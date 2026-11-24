import { useEffect, useState } from "react";
import { Brain, ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { splitThinking } from "@/lib/openclawPresentation";
import { cn } from "@/lib/utils";
import { Markdown } from "./Markdown";

export function ThinkingMessage({ content, streaming = false }: { content: string; streaming?: boolean }) {
  const parts = splitThinking(content, streaming);
  const [open, setOpen] = useState(parts.active);
  useEffect(() => { setOpen(parts.active); }, [parts.active]);
  return <>
    {(parts.reasoning || parts.active) && (
      <Collapsible open={open} onOpenChange={setOpen} className="mb-3 overflow-hidden rounded-md border border-border bg-background/60">
        <CollapsibleTrigger asChild>
          <Button variant="ghost" className="h-auto min-h-11 w-full justify-start whitespace-normal px-3 text-muted-foreground">
            <Brain aria-hidden className={cn(parts.active && "motion-safe:animate-pulse")} />
            <span>תהליך חשיבה</span>
            <ChevronDown aria-hidden className={cn("ms-auto motion-safe:transition-transform", open && "rotate-180")} />
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent className="max-h-72 overflow-y-auto border-t border-border px-3 py-3">
          <div dir="auto" className="whitespace-pre-wrap break-words font-mono text-sm leading-relaxed text-muted-foreground">{parts.reasoning}</div>
        </CollapsibleContent>
      </Collapsible>
    )}
    {parts.answer && <Markdown>{parts.answer}</Markdown>}
  </>;
}