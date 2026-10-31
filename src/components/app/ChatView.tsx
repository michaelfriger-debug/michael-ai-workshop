import { useEffect, useRef, useState, type ReactNode } from "react";
import { AlertCircle, ArrowUp, ChevronDown, FileText, Mic, Paperclip, RefreshCw, Square, X } from "lucide-react";
import { workspaces, type Attachment, type Message } from "@/mocks/data";
import { ApiError, getModels, streamChat, uploadChatAttachment, workspaceReply, type ApiModel } from "@/lib/api";
import { Markdown } from "./Markdown";
import { PageHeader } from "./PageHeader";
import { cn } from "@/lib/utils";

export function ModelSelector({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  const [models, setModels] = useState<ApiModel[]>([]);
  useEffect(() => { getModels().then((d) => setModels(d.models)).catch(() => setModels([])); }, []);
  const label = models.find((m) => m.id === value)?.name ?? value;
  return (
    <div className="relative">
      <button onClick={() => setOpen(!open)} aria-haspopup="listbox" aria-expanded={open} className="flex min-h-11 items-center gap-2 rounded-lg border border-border px-3 text-sm font-normal hover:bg-accent">
        <span className="max-w-[45vw] truncate">{label}</span>
        <ChevronDown className="size-4" />
      </button>
      {open && (
        <ul role="listbox" className="absolute top-full left-0 z-40 mt-1 w-64 rounded-lg border border-border bg-popover p-1 shadow-lg">
          {models.map((m) => (
            <li key={m.id}>
              <button role="option" aria-selected={m.id === value} onClick={() => { onChange(m.id); setOpen(false); }} className={cn("flex min-h-11 w-full items-center justify-between rounded-md px-3 text-sm hover:bg-accent", m.id === value && "bg-accent font-medium")}>
                <span>{m.icon ? `${m.icon} ` : ""}{m.name}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Bubble({ m, onRetry, onEdit }: { m: Message; onRetry: () => void; onEdit?: (() => void) | undefined }) {
  if (m.error)
    return (
      <div role="alert" className="flex w-fit max-w-full flex-wrap items-center gap-2 rounded-lg border border-destructive/40 bg-error-soft px-3 py-1 text-destructive">
        <AlertCircle className="size-5 shrink-0" />
        <span>{m.error}</span>
        <button onClick={onRetry} className="flex min-h-11 items-center gap-1 px-2 font-medium underline">
          <RefreshCw className="size-4" /> נסה שוב
        </button>
      </div>
    );
  if (m.role === "user")
    return (
      <div className="flex flex-col items-start gap-1">
        <div className="max-w-[85%] rounded-2xl bg-user-bubble px-4 py-3 text-user-bubble-foreground md:max-w-[70%]">{m.content}</div>
        {m.attachments?.map((a) => (
          <span key={a.id} className="flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs text-muted-foreground"><FileText className="size-3" />{a.name}</span>
        ))}
        {onEdit && <button onClick={onEdit} className="min-h-11 px-2 text-xs text-muted-foreground hover:underline">עריכה</button>}
      </div>
    );
  return (
    <div className="flex justify-end">
      <div className="max-w-[92%] rounded-2xl bg-muted px-4 py-3 md:max-w-[75%]">
        {m.author && <div className="mb-1 text-sm text-muted-foreground">{m.author}</div>}
        <Markdown>{m.content}</Markdown>
      </div>
    </div>
  );
}

export function ChatView({ title, initialMessages = [], initialModel, placeholder = "כתוב הודעה...", empty, workspaceId, chatId }: {
  title: ReactNode; initialMessages?: Message[]; initialModel: string; placeholder?: string; empty?: ReactNode;
  workspaceId?: string | undefined; chatId?: string | undefined;
}) {
  const [messages, setMessages] = useState<Message[]>(initialMessages);
  const [model, setModel] = useState(initialModel);
  const [text, setText] = useState("");
  const [pending, setPending] = useState<Attachment[]>([]);
  const [thinking, setThinking] = useState(false);
  const [listening, setListening] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => { setMessages(initialMessages); }, [initialMessages]);
  useEffect(() => endRef.current?.scrollIntoView({ block: "end" }), [messages, thinking]);

  const mention = text.match(/@(\S*)$/)?.[1];
  const mentionList = mention !== undefined ? workspaces.filter((w) => w.name.toLowerCase().startsWith(mention.toLowerCase())) : [];

  const [streaming, setStreaming] = useState("");
  const [uploading, setUploading] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const respond = async (history: Message[], attachmentIds: string[]) => {
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setThinking(true); setStreaming("");
    const last = history.at(-1)?.content ?? "";
    try {
      const answer = workspaceId && chatId
        ? await workspaceReply(workspaceId, chatId, { content: last, model, attachmentIds }, ctrl.signal)
        : await streamChat(
            { messages: history.filter((m) => !m.error).map((m) => ({ role: m.role, content: m.content })), model, workspaceId: workspaceId ?? null, chatId: chatId ?? null, attachmentIds },
            setStreaming, ctrl.signal);
      setMessages((p) => [...p, { role: "assistant", content: answer, model, createdAt: Date.now() }]);
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 0)) {
        setMessages((p) => [...p, { role: "assistant", content: "", error: e instanceof Error ? e.message : "אירעה שגיאה" }]);
      }
    } finally {
      setThinking(false); setStreaming(""); abortRef.current = null;
    }
  };
  const send = () => {
    const t = text.trim();
    if (!t || thinking || uploading) return;
    const userMsg: Message = { role: "user", content: t, attachments: pending.length ? pending : undefined, model, createdAt: Date.now() };
    const next = [...messages, userMsg];
    setMessages(next);
    setText(""); setPending([]);
    void respond(next, pending.map((a) => a.id));
  };
  const retry = (i: number) => {
    if (thinking) return;
    const history = messages.filter((_, j) => j !== i).slice(0, i);
    setMessages(history);
    const lastUser = [...history].reverse().find((m) => m.role === "user");
    void respond(history, lastUser?.attachments?.map((a) => a.id) ?? []);
  };
  const stop = () => { abortRef.current?.abort(); };
  const onFiles = async (files: File[]) => {
    setUploading(true);
    try {
      for (const f of files) {
        const att = await uploadChatAttachment(f);
        setPending((p) => [...p, { id: att.id, name: att.name || f.name, size: `${Math.ceil((att.size ?? f.size) / 1024)}KB` }]);
      }
    } catch (e) {
      setMessages((p) => [...p, { role: "assistant", content: "", error: e instanceof Error ? e.message : "העלאה נכשלה" }]);
    } finally { setUploading(false); }
  };

  return (
    <>
      <PageHeader title={title}><ModelSelector value={model} onChange={setModel} /></PageHeader>
      <div className="flex-1 overflow-y-auto overflow-x-hidden">
        <div className="mx-auto flex max-w-3xl flex-col gap-5 px-3 py-6 md:px-6">
          {messages.length === 0 && empty}
          {messages.map((m, i) => (
            <Bubble key={i} m={m} onRetry={() => retry(i)} onEdit={m.role === "user" && !thinking ? () => { setText(m.content); setMessages((p) => p.slice(0, i)); } : undefined} />
          ))}
          {thinking && (
            <div className="flex justify-end">{streaming ? <div className="max-w-[92%] rounded-2xl bg-muted px-4 py-3 md:max-w-[75%]"><Markdown>{streaming}</Markdown></div> : <div className="rounded-2xl bg-muted px-4 py-3 text-sm text-muted-foreground animate-pulse">חושב...</div>}</div>
          )}
          <div ref={endRef} />
        </div>
      </div>
      <div className="shrink-0 border-t border-border px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:px-6">
        <div className="mx-auto max-w-3xl">
          {pending.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-2">
              {pending.map((a) => (
                <span key={a.id} className="flex items-center gap-1 rounded-lg border border-border bg-muted ps-3 text-sm">
                  <FileText className="size-4" /> {a.name}
                  <button aria-label={`הסר ${a.name}`} onClick={() => setPending((p) => p.filter((x) => x.id !== a.id))} className="grid size-11 place-items-center"><X className="size-4" /></button>
                </span>
              ))}
            </div>
          )}
          <div className="relative flex items-end gap-1 rounded-2xl border border-input bg-background p-1.5">
            {mentionList.length > 0 && (
              <ul className="absolute bottom-full right-0 mb-2 w-56 rounded-lg border border-border bg-popover p-1 shadow-lg">
                {mentionList.map((w) => (
                  <li key={w.id}><button onClick={() => setText(text.replace(/@\S*$/, `@${w.name} `))} className="min-h-11 w-full rounded-md px-3 text-start text-sm hover:bg-accent">@{w.name}</button></li>
                ))}
              </ul>
            )}
            <input ref={fileRef} type="file" hidden multiple onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = "";
              void onFiles(files);
            }} />
            <button aria-label="צרף קובץ" disabled={uploading || thinking} onClick={() => fileRef.current?.click()} className="grid size-11 shrink-0 place-items-center rounded-xl text-muted-foreground hover:bg-accent disabled:opacity-50"><Paperclip className="size-5" /></button>
            <button aria-label="הקלטה קולית" aria-pressed={listening} onClick={() => setListening(!listening)} className={cn("grid size-11 shrink-0 place-items-center rounded-xl text-muted-foreground hover:bg-accent", listening && "text-destructive")}><Mic className="size-5" /></button>
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
              rows={1}
              placeholder={placeholder}
              aria-label="הודעה"
              className="max-h-40 min-h-11 min-w-0 flex-1 resize-none bg-transparent px-2 py-2.5 text-base outline-none field-sizing-content"
            />
            {thinking ? (
              <button aria-label="עצור" onClick={stop} className="grid size-11 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground"><Square className="size-4" /></button>
            ) : (
              <button aria-label="שלח" onClick={send} className="grid size-11 shrink-0 place-items-center rounded-xl bg-send text-send-foreground disabled:opacity-50" disabled={!text.trim() || uploading}><ArrowUp className="size-5" /></button>
            )}
          </div>
          <p className="mt-2 text-center text-xs text-muted-foreground">Michael AI יכול לטעות. בדוק מידע חשוב. {uploading ? "מעלה קובץ..." : ""}</p>
        </div>
      </div>
    </>
  );
}
