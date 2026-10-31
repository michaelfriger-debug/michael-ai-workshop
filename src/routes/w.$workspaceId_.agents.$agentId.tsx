import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { useState } from "react";
import { ArrowRight, Check, ImagePlus, Play, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/app/PageHeader";
import { ModelSelector } from "@/components/app/ChatView";
import { Btn, Card, Empty, Row, Toggle, inputCls } from "@/components/app/ui";
import { modelLabel, type ContentPost, type DiscoveredGroup } from "@/mocks/data";
import { cn } from "@/lib/utils";
import { discoveredGroupAction, getWorkspace, runAgent, toLegacySchedule, updateAgent, uploadPostImage, type AgentPatch } from "@/lib/api";

export const Route = createFileRoute("/w/$workspaceId_/agents/$agentId")({
  ssr: false,
  loader: async ({ params }) => {
    const ws = await getWorkspace(params.workspaceId);
    const agent = ws?.agents.find((a) => a.id === params.agentId);
    if (!ws || !agent) throw notFound();
    return { ws, agent };
  },
  head: ({ loaderData }) => ({
    meta: [
      { title: `${loaderData?.agent.name ?? "סוכן"} · Michael AI` },
      { name: "description", content: "הגדרות סוכן: הוראות, חיבורים, תוכן, תזמון, כלים ומודל" },
      { property: "og:title", content: `${loaderData?.agent.name ?? "סוכן"} · Michael AI` },
      { property: "og:description", content: "הגדרות סוכן ב־Michael AI" },
    ],
  }),
  component: AgentPage,
});

const views = [
  ["details", "פרטים"], ["instructions", "הוראות"], ["connections", "חיבורים"], ["content", "תוכן"],
  ["schedule", "תזמון"], ["tools", "כלים"], ["model", "מודל"], ["groups", "קבוצות שנמצאו"],
] as const;
type View = (typeof views)[number][0];
const days = ["א׳", "ב׳", "ג׳", "ד׳", "ה׳", "ו׳", "ש׳"];
const statusTxt: Record<ContentPost["status"], string> = { draft: "טיוטה", scheduled: "מתוזמן", published: "פורסם" };

type PostImage = { filename: string; path: string; type: string; size: number; originalName: string };

function PostEditor({ post, queue, onSave, busy, onDone }: {
  post?: ContentPost | undefined; queue: ContentPost[]; busy: boolean;
  onSave: (contentQueue: Record<string, unknown>[]) => Promise<boolean>; onDone: () => void;
}) {
  const raw = post?.raw ?? {};
  const [timing, setTiming] = useState(post?.timing ?? "immediate");
  const [images, setImages] = useState<PostImage[]>(Array.isArray(raw.images) ? (raw.images as PostImage[]) : []);
  const [uploading, setUploading] = useState(false);
  const addImage = async (f: File) => {
    setUploading(true);
    try { const r = await uploadPostImage(f); setImages((p) => [...p, { ...r, originalName: f.name }]); }
    catch (e) { toast.error(e instanceof Error ? e.message : "העלאת התמונה נכשלה"); }
    finally { setUploading(false); }
  };
  return (
    <form className="space-y-3 rounded-xl border border-border p-4" onSubmit={async (e) => {
      e.preventDefault();
      const fd = new FormData(e.currentTarget);
      const scheduledAt = String(fd.get("scheduledAt") ?? "");
      // Same postData fields as legacy savePost
      const postData = {
        title: String(raw.title ?? "").trim() || "Untitled post",
        mode: raw.mode ?? "exact",
        text: String(fd.get("text") ?? "").trim(),
        targetGroup: raw.targetGroup ?? null,
        timing,
        scheduledAt: timing === "scheduled" ? scheduledAt : null,
        timezone: "Asia/Jerusalem",
        images: images.map((i) => ({ filename: i.filename, path: i.path, type: i.type, size: i.size, originalName: i.originalName })),
        status: "scheduled",
        updatedAt: Date.now(),
      };
      const list = queue.map((q) => q.raw ?? { id: q.id, publicId: q.publicId, text: q.text, timing: q.timing, scheduledAt: q.scheduledAt ?? null, status: q.status });
      const next = post
        ? list.map((q) => (String(q.id) === String(post.id) ? { ...q, ...postData } : q))
        : [...list, { id: Date.now().toString(), ...postData, createdAt: Date.now() }];
      if (await onSave(next)) onDone();
    }}>
      <h3 className="font-bold">{post ? "עריכת פוסט" : "פוסט חדש"}</h3>
      <textarea name="text" className={inputCls + " min-h-28"} defaultValue={post?.text} placeholder="תוכן הפוסט" required />
      <input className={inputCls} defaultValue={post?.labels.join(", ")} placeholder="תוויות (מופרדות בפסיק)" />
      <div className="flex flex-wrap gap-2">
        {images.map((img, i) => <img key={i} src={img.path} alt="" className="size-16 rounded-lg object-cover" />)}
        <label className="grid size-16 cursor-pointer place-items-center rounded-lg border border-dashed border-border text-muted-foreground" aria-label="הוסף תמונה">
          <ImagePlus className="size-5" />
          <input type="file" accept="image/jpeg,image/png,image/webp" hidden disabled={uploading} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void addImage(f); }} />
        </label>
      </div>
      <div className="flex gap-2">
        {(["immediate", "scheduled"] as const).map((t) => (
          <Btn key={t} type="button" variant={timing === t ? "primary" : "outline"} onClick={() => setTiming(t)}>{t === "immediate" ? "מיידי" : "מתוזמן"}</Btn>
        ))}
      </div>
      {timing === "scheduled" && <input name="scheduledAt" type="datetime-local" className={inputCls} defaultValue={post?.scheduledAt?.replace(" ", "T")} aria-label="מועד פרסום" required />}
      <div className="flex gap-2"><Btn variant="primary" disabled={busy || uploading}>שמור</Btn><Btn type="button" variant="ghost" onClick={onDone}>ביטול</Btn></div>
    </form>
  );
}

function AgentPage() {
  const { ws, agent } = Route.useLoaderData();
  const [view, setView] = useState<View>("details");
  const [instructions, setInstructions] = useState(agent.instructions);
  const [connections, setConnections] = useState(agent.connections);
  const [schedule, setSchedule] = useState(agent.schedule);
  const [tools, setTools] = useState(agent.tools);
  const [model, setModel] = useState(agent.model);
  const [groups, setGroups] = useState<DiscoveredGroup[]>(agent.discoveredGroups);
  const [editing, setEditing] = useState<ContentPost | "new" | null>(null);
  const [newConn, setNewConn] = useState("");
  const [busy, setBusy] = useState(false);
  const [queue, setQueue] = useState<ContentPost[]>(agent.contentQueue);
  const act = async (fn: () => Promise<unknown>, ok: string): Promise<boolean> => {
    if (busy) return false;
    setBusy(true);
    try { await fn(); toast.success(ok); return true; } catch (e) { toast.error(e instanceof Error ? e.message : "הפעולה נכשלה", { action: { label: "נסה שוב", onClick: () => void act(fn, ok) } }); return false; } finally { setBusy(false); }
  };
  const save = (patch: AgentPatch) => act(() => updateAgent(ws.id, agent.id, patch), "נשמר");
  const groupAct = (g: DiscoveredGroup, action: "approve" | "reject") =>
    act(async () => { await discoveredGroupAction(ws.id, agent.id, g.id, action); setGroups((p) => p.map((x) => x.id === g.id ? { ...x, status: action === "approve" ? "approved" : "rejected" } : x)); }, action === "approve" ? "הקבוצה אושרה" : "הקבוצה נדחתה");

  return (
    <>
      <PageHeader
        title={<><Link to="/w/$workspaceId/$section" params={{ workspaceId: ws.id, section: "agents" }} aria-label="חזרה" className="grid size-11 place-items-center rounded-lg hover:bg-accent"><ArrowRight className="size-5" /></Link><span className="truncate">{agent.name}</span></>}
        actions={<Btn variant="primary" disabled={busy} onClick={() => act(() => runAgent(ws.id, agent.id), "הסוכן הופעל")}><Play className="size-4" /><span className="max-sm:hidden">הרץ עכשיו</span></Btn>}
      />
      <div className="flex-1 overflow-y-auto overflow-x-hidden">
        <div className="mx-auto max-w-4xl space-y-4 p-4 md:p-8">
          <nav className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none]">
            {views.map(([id, l]) => (
              <button key={id} onClick={() => setView(id)} className={cn("min-h-11 shrink-0 rounded-full border border-border px-4 text-sm", view === id ? "bg-primary text-primary-foreground" : "hover:bg-accent")}>{l}</button>
            ))}
          </nav>

          {view === "details" && (
            <Card title="פרטי הסוכן">
              <Row meta={agent.description}>תיאור</Row>
              <Row meta={modelLabel(model)}>מודל</Row>
              <Row meta={`${schedule.time} · ${schedule.days.map((d) => days[d]).join(" ")}`}>תזמון</Row>
              <Row meta={agent.lastRun}>הרצה אחרונה</Row>
              <Row meta={`${queue.length} פוסטים`}>תור תוכן</Row>
            </Card>
          )}
          {view === "instructions" && (
            <Card title="הוראות">
              <textarea className={inputCls + " min-h-40"} value={instructions} onChange={(e) => setInstructions(e.target.value)} aria-label="הוראות הסוכן" />
              <Btn variant="primary" className="mt-3" disabled={busy} onClick={() => save({ instructions: instructions.trim() })}>שמור</Btn>
            </Card>
          )}
          {view === "connections" && (
            <Card title="חיבורים">
              {connections.map((c) => <Row key={c.id} meta={<button aria-label={`הסר ${c.name}`} onClick={() => setConnections((p) => p.filter((x) => x.id !== c.id))} className="grid size-11 place-items-center rounded-lg text-destructive hover:bg-error-soft"><Trash2 className="size-4" /></button>}>{c.name}</Row>)}
              {!connections.length && <Empty>אין חיבורים</Empty>}
              <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (newConn.trim()) { setConnections((p) => [...p, { id: Date.now().toString(), type: "custom", name: newConn.trim(), status: "not_connected" }]); setNewConn(""); } }}>
                <input className={inputCls} value={newConn} onChange={(e) => setNewConn(e.target.value)} placeholder="שם חיבור חדש" />
                <Btn><Plus className="size-4" /> הוסף</Btn>
              </form>
              <Btn variant="primary" className="mt-3" disabled={busy} onClick={() => save({ connections: connections.map((c) => ({ ...c, status: c.status ?? "not_connected" })) })}>שמור חיבורים</Btn>
            </Card>
          )}
          {view === "content" && (
            <Card title="תור תוכן" action={!editing && <Btn onClick={() => setEditing("new")}><Plus className="size-4" /> פוסט חדש</Btn>}>
              {editing ? <PostEditor post={editing === "new" ? undefined : editing} queue={queue} busy={busy} onSave={(contentQueue) => act(async () => { const r = await updateAgent<{ contentQueue?: Record<string, unknown>[] }>(ws.id, agent.id, { contentQueue }); const saved = r.agent?.contentQueue ?? contentQueue; setQueue(saved.map((p) => ({ id: String(p.id), publicId: String(p.publicId ?? ""), text: String(p.text ?? ""), labels: Array.isArray(p.labels) ? p.labels.map(String) : [], status: (["draft", "scheduled", "published"].includes(String(p.status)) ? p.status : "draft") as ContentPost["status"], timing: p.timing === "scheduled" ? "scheduled" : "immediate", ...(p.scheduledAt ? { scheduledAt: String(p.scheduledAt) } : {}), raw: p }))); }, "הפוסט נשמר")} onDone={() => setEditing(null)} /> :
                queue.map((p) => (
                  <Row key={p.id} meta={<Btn variant="ghost" onClick={() => setEditing(p)}>עריכה</Btn>}>
                    <div className="truncate">{p.text}</div>
                    <div className="text-sm text-muted-foreground">{statusTxt[p.status]}{p.scheduledAt ? ` · ${p.scheduledAt}` : ""} · {p.labels.join(", ")}</div>
                  </Row>
                ))}
            </Card>
          )}
          {view === "schedule" && (
            <Card title="תזמון" action={<Toggle label="תזמון פעיל" checked={schedule.enabled} onChange={(v) => setSchedule({ ...schedule, enabled: v })} />}>
              <div className="flex flex-wrap gap-2">
                {days.map((d, i) => {
                  const on = schedule.days.includes(i);
                  return <button key={i} aria-pressed={on} onClick={() => setSchedule({ ...schedule, days: on ? schedule.days.filter((x) => x !== i) : [...schedule.days, i] })} className={cn("size-11 rounded-full border border-border", on && "bg-primary text-primary-foreground")}>{d}</button>;
                })}
              </div>
              <label className="mt-4 block text-sm">שעה<input type="time" className={inputCls + " mt-1 max-w-40"} value={schedule.time} onChange={(e) => setSchedule({ ...schedule, time: e.target.value })} /></label>
              <Btn variant="primary" className="mt-3" disabled={busy} onClick={() => save({ schedule: toLegacySchedule(schedule, agent.schedule) })}>שמור תזמון</Btn>
            </Card>
          )}
          {view === "tools" && (
            <Card title="כלים">
              {tools.map((t) => <Row key={t.id} meta={<Toggle label={t.name} checked={t.enabled} onChange={(v) => { const next = tools.map((x) => x.id === t.id ? { ...x, enabled: v } : x); setTools(next); void save({ tools: next.filter((x) => x.enabled).map((x) => x.id) }); }} />}>{t.name}</Row>)}
            </Card>
          )}
          {view === "model" && <Card title="מודל"><ModelSelector value={model} onChange={(m) => { setModel(m); void save({ model: m }); }} /></Card>}
          {view === "groups" && (
            <Card title="קבוצות פייסבוק שנמצאו">
              {groups.map((g) => (
                <Row key={g.id} meta={g.status === "pending" ? (
                  <div className="flex gap-1">
                    <button aria-label="אשר" disabled={busy} onClick={() => groupAct(g, "approve")} className="grid size-11 place-items-center rounded-lg text-success hover:bg-accent"><Check className="size-5" /></button>
                    <button aria-label="דחה" disabled={busy} onClick={() => groupAct(g, "reject")} className="grid size-11 place-items-center rounded-lg text-destructive hover:bg-accent"><X className="size-5" /></button>
                  </div>
                ) : g.status === "approved" ? <Btn variant="outline" onClick={() => { setView("content"); setEditing("new"); }}>צור פוסט</Btn> : <span>נדחתה</span>}>
                  <div className="truncate">{g.name}</div><div className="text-sm text-muted-foreground">{g.members} חברים</div>
                </Row>
              ))}
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
