import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { useState } from "react";
import { Bot, Play, Plus } from "lucide-react";
import { PageHeader } from "@/components/app/PageHeader";
import { Btn, Card, Empty, Row, Toggle, inputCls } from "@/components/app/ui";
import { sections, WorkspaceNav, type SectionId } from "@/components/app/WorkspaceNav";
import { findWorkspace } from "@/mocks/data";
import { toast } from "sonner";
import { setTaskEnabled } from "@/lib/api";

export const Route = createFileRoute("/w/$workspaceId_/$section")({
  loader: ({ params }) => {
    const ws = findWorkspace(params.workspaceId);
    const section = sections.find((s) => s.id === params.section);
    if (!ws || !section) throw notFound();
    return { ws, section };
  },
  head: ({ loaderData }) => ({
    meta: [
      { title: `${loaderData?.section.label ?? ""} · ${loaderData?.ws.name ?? ""} · Michael AI` },
      { name: "description", content: "ניהול סביבת עבודה ב־Michael AI" },
      { property: "og:title", content: `${loaderData?.section.label ?? "סביבה"} · Michael AI` },
      { property: "og:description", content: "ניהול סביבת עבודה ב־Michael AI" },
    ],
  }),
  component: SectionPage,
});

function CreateForm({ kind }: { kind: string }) {
  const [open, setOpen] = useState(false);
  if (!open) return <Btn onClick={() => setOpen(true)}><Plus className="size-4" /> {kind} חדש</Btn>;
  return (
    <form className="mb-4 space-y-2 rounded-xl border border-border p-4" onSubmit={(e) => { e.preventDefault(); setOpen(false); toast.success("נשמר (דמו)"); }}>
      <input className={inputCls} placeholder="שם" required />
      <textarea className={inputCls + " min-h-24"} placeholder="הוראות" />
      <div className="flex gap-2"><Btn variant="primary">שמור</Btn><Btn type="button" variant="ghost" onClick={() => setOpen(false)}>ביטול</Btn></div>
    </form>
  );
}

function SectionPage() {
  const { ws, section } = Route.useLoaderData();
  const id = section.id as SectionId;
  const [tasks, setTasks] = useState(ws.tasks);

  return (
    <>
      <PageHeader title={<span className="truncate">{ws.name} · {section.label}</span>} />
      <div className="flex-1 overflow-y-auto overflow-x-hidden">
        <div className="mx-auto max-w-4xl space-y-4 p-4 md:p-8">
          <WorkspaceNav workspaceId={ws.id} current={id} />
          <Card title={section.label} action={id === "agents" ? <CreateForm kind="סוכן" /> : id === "tasks" ? <CreateForm kind="משימה" /> : id === "prompts" ? <CreateForm kind="פרומפט" /> : undefined}>
            {id === "agents" && (ws.agents.length ? ws.agents.map((a) => (
              <Link key={a.id} to="/w/$workspaceId/agents/$agentId" params={{ workspaceId: ws.id, agentId: a.id }} className="flex min-h-14 items-center gap-3 border-t border-border py-2 first:border-t-0 hover:bg-accent/50">
                <Bot className="size-5" /><div className="min-w-0 flex-1"><div className="truncate font-medium">{a.name}</div><div className="truncate text-sm text-muted-foreground">{a.description}</div></div>
                <span className="text-sm text-muted-foreground">{a.lastRun}</span>
              </Link>
            )) : <Empty>אין סוכנים</Empty>)}
            {id === "tasks" && (tasks.length ? tasks.map((t) => (
              <Row key={t.id} meta={<div className="flex items-center gap-1"><Toggle label="הפעלה" checked={t.enabled} onChange={async (v) => { setTasks((p) => p.map((x) => x.id === t.id ? { ...x, enabled: v } : x)); try { await setTaskEnabled(ws.id, t.id, v); } catch (e) { setTasks((p) => p.map((x) => x.id === t.id ? { ...x, enabled: !v } : x)); toast.error(e instanceof Error ? e.message : "הפעולה נכשלה"); } }} /><button aria-label="הרץ עכשיו" onClick={() => toast("המשימה נשלחה להרצה (דמו)")} className="grid size-11 place-items-center rounded-lg hover:bg-accent"><Play className="size-4" /></button></div>}>
                <div className="font-medium">{t.name}</div><div className="truncate text-sm text-muted-foreground">{t.schedule} · הבא: {t.nextRunAt}</div>
              </Row>
            )) : <Empty>אין משימות מתוזמנות</Empty>)}
            {id === "prompts" && (ws.prompts.length ? ws.prompts.map((p) => (
              <Row key={p.id} meta={<Btn variant="ghost" onClick={() => { navigator.clipboard?.writeText(p.body); toast("הועתק"); }}>העתק</Btn>}>
                <div className="font-medium">{p.title}</div><div className="truncate text-sm text-muted-foreground">{p.body}</div>
              </Row>
            )) : <Empty>הספרייה ריקה</Empty>)}
            {id === "results" && (ws.results.length ? ws.results.map((r) => <Row key={r.id} meta={r.at}><div className="font-medium">{r.title}</div><div className="text-sm text-muted-foreground">{r.summary}</div></Row>) : <Empty>אין תוצאות עדיין</Empty>)}
            {id === "activity" && (ws.activity.length ? ws.activity.map((a) => <Row key={a.id} meta={a.at}>{a.text}</Row>) : <Empty>אין פעילות</Empty>)}
            {id === "memory" && (ws.memory.length ? ws.memory.map((m, i) => <Row key={i}>{m}</Row>) : <Empty>אין זיכרון שמור</Empty>)}
          </Card>
        </div>
      </div>
    </>
  );
}
