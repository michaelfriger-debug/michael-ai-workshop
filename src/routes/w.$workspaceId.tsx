import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { useState } from "react";
import { FileCode, FileImage, FileText, Files, MessageSquare, MessagesSquare, MoreHorizontal, Pencil, Plus, ScrollText, Upload } from "lucide-react";
import { PageHeader } from "@/components/app/PageHeader";
import { Btn, Card, Empty, Row, inputCls } from "@/components/app/ui";
import { WorkspaceNav } from "@/components/app/WorkspaceNav";
import type { WorkspaceFile } from "@/mocks/data";
import { toast } from "sonner";
import { MAX_UPLOAD_BYTES, WORKSPACE_FILE_ACCEPT, getAgents, getWorkspace, getWorkspaceChatList, uploadWorkspaceFile } from "@/lib/api";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/w/$workspaceId")({
  ssr: false,
  loader: async ({ params }) => {
    const ws = await getWorkspace(params.workspaceId);
    if (!ws) throw notFound();
    const [chats, agents] = await Promise.all([getWorkspaceChatList(ws.id).catch(() => []), getAgents()]);
    return { ws, chats, agents };
  },
  head: ({ loaderData }) => ({
    meta: [
      { title: `${loaderData?.ws.name ?? "סביבת עבודה"} · Michael AI` },
      { name: "description", content: "הוראות, קבצים ושיחות של סביבת העבודה" },
      { property: "og:title", content: `${loaderData?.ws.name ?? "סביבת עבודה"} · Michael AI` },
      { property: "og:description", content: "הוראות, קבצים ושיחות של סביבת העבודה" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: WorkspacePage,
});

const fileIcon = (k: WorkspaceFile["kind"]) => (k === "sql" ? <FileCode className="size-5" /> : k === "image" ? <FileImage className="size-5" /> : <FileText className="size-5" />);

function WorkspacePage() {
  const { ws, chats, agents } = Route.useLoaderData();
  const [tab, setTab] = useState<"chats" | "files" | "instructions">("chats");
  const [editing, setEditing] = useState(false);
  const [instructions, setInstructions] = useState(ws.instructions);
  const [files, setFiles] = useState(ws.files);
  const [upload, setUpload] = useState<{ name: string; p: number } | null>(null);
  const agent = agents.find((a) => a.id === ws.defaultAgent);

  const instructionsCard = (
    <Card title="הוראות" icon={<ScrollText className="size-5" />} action={<button aria-label="ערוך הוראות" onClick={() => setEditing(!editing)} className="grid size-11 place-items-center rounded-lg text-muted-foreground hover:bg-accent"><Pencil className="size-4" /></button>}>
      {editing ? (
        <div className="space-y-2">
          <textarea className={cn(inputCls, "min-h-28")} value={instructions} onChange={(e) => setInstructions(e.target.value)} aria-label="הוראות" />
          <Btn variant="primary" onClick={() => setEditing(false)}>שמור</Btn>
        </div>
      ) : (
        <p className="leading-relaxed text-muted-foreground">{instructions}</p>
      )}
      <div className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
        סוכן ברירת מחדל: <span className="rounded-md border border-border bg-muted px-2 py-1">{agent?.short}</span>
      </div>
    </Card>
  );
  // legacy uploadWorkspaceFile(): one file, 20 MB limit, then reload the files list
  const onUpload = async (f: File) => {
    if (f.size > MAX_UPLOAD_BYTES) { toast.error("הקובץ גדול מ-20 MB"); return; }
    setUpload({ name: f.name, p: 0 });
    try {
      await uploadWorkspaceFile(ws.id, f, (p) => setUpload({ name: f.name, p }));
      const fresh = await getWorkspace(ws.id);
      if (fresh) setFiles(fresh.files);
      toast.success("הקובץ הועלה");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "העלאת הקובץ נכשלה");
    } finally { setUpload(null); }
  };
  const filesCard = (
    <Card title="קבצים" icon={<Files className="size-5" />} action={
      <label className={cn("flex min-h-11 cursor-pointer items-center gap-1 px-2 text-sm text-user-bubble-foreground", upload && "pointer-events-none opacity-50")}>
        <Upload className="size-4" /> העלאה
        <input type="file" hidden accept={WORKSPACE_FILE_ACCEPT} disabled={!!upload} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void onUpload(f); }} />
      </label>
    }>
      {upload && (
        <div className="mb-2 space-y-1" aria-live="polite">
          <div className="flex justify-between text-sm"><span className="truncate">{upload.name}</span><span>{Math.round(upload.p * 100)}%</span></div>
          <div className="h-2 overflow-hidden rounded-full bg-muted"><div className="h-full bg-send transition-all" style={{ width: `${Math.round(upload.p * 100)}%` }} /></div>
        </div>
      )}
      {files.length ? files.map((f) => <Row key={f.id} icon={fileIcon(f.kind)} meta={f.size}>{f.name}</Row>) : <Empty>אין קבצים עדיין (עד 20MB)</Empty>}
    </Card>
  );
  const chatsList = chats.length ? (
    chats.map((c) => (
      <Link key={c.id} to="/chat/$chatId" params={{ chatId: c.id }} search={{ w: ws.id }} className="flex min-h-14 items-center gap-3 border-t border-border py-2 first:border-t-0 hover:bg-accent/50 max-md:mb-3 max-md:rounded-xl max-md:border max-md:px-4 max-md:py-3">
        <MessageSquare className="size-5 shrink-0 text-muted-foreground md:hidden" />
        <div className="min-w-0 flex-1">
          <div className="truncate">{c.title}</div>
          <div className="text-sm text-muted-foreground md:hidden">{c.meta}</div>
        </div>
        <div className="hidden shrink-0 text-sm text-muted-foreground md:block">{c.meta}</div>
      </Link>
    ))
  ) : <Empty>אין שיחות בסביבה הזו</Empty>;
  const newChat = (cls?: string) => (
    <Link to="/" className={cn("inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-primary px-5 text-sm font-medium text-primary-foreground", cls)}>
      <Plus className="size-4" /> שיחה חדשה בסביבה
    </Link>
  );

  return (
    <>
      <PageHeader title={<span className="truncate">{ws.name}</span>} actions={<button aria-label="אפשרויות" className="grid size-11 place-items-center rounded-lg hover:bg-accent md:hidden"><MoreHorizontal className="size-5" /></button>} />
      <div className="flex-1 overflow-y-auto overflow-x-hidden">
        {/* Desktop: cards */}
        <div className="mx-auto hidden max-w-5xl space-y-5 p-8 md:block">
          <div className="flex items-start gap-4">
            <div className="flex-1">
              <h1 className="text-3xl font-bold">{ws.name}</h1>
              <p className="mt-1 text-muted-foreground">{ws.subtitle}</p>
            </div>
            {newChat()}
          </div>
          <WorkspaceNav workspaceId={ws.id} />
          <div className="grid grid-cols-2 gap-5">{instructionsCard}{filesCard}</div>
          <Card title="שיחות בסביבה" icon={<MessagesSquare className="size-5" />}>{chatsList}</Card>
        </div>

        {/* Mobile: tabs */}
        <div className="flex min-h-full flex-col md:hidden">
          <div role="tablist" className="flex border-b border-border">
            {([["chats", "שיחות"], ["files", "קבצים"], ["instructions", "הוראות"]] as const).map(([id, l]) => (
              <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={cn("min-h-12 flex-1 border-b-2 text-base", tab === id ? "border-foreground font-bold" : "border-transparent text-muted-foreground")}>{l}</button>
            ))}
          </div>
          <div className="flex-1 space-y-3 p-4">
            {tab === "chats" && (<><p className="rounded-xl bg-muted p-4 text-muted-foreground">{ws.subtitle}. {instructions}</p><div>{chatsList}</div></>)}
            {tab === "files" && filesCard}
            {tab === "instructions" && instructionsCard}
            <WorkspaceNav workspaceId={ws.id} />
          </div>
          <div className="sticky bottom-0 bg-background p-4">{newChat("w-full min-h-14 text-base")}</div>
        </div>
      </div>
    </>
  );
}
