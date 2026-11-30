import { createFileRoute, notFound } from "@tanstack/react-router";
import { Bot, Feather, Plus } from "lucide-react";
import { HermesLists } from "@/components/app/HermesLists";
import { HermesDailyLife } from "@/components/app/HermesDailyLife";
import { ChatView } from "@/components/app/ChatView";
import { StatusDot, statusLabel } from "@/components/app/StatusDot";
import { useEffect, useMemo, useState } from "react";
import { getAgents } from "@/lib/api";
import { getAgentLastChat, getLocalChat, setAgentLastChat, setStoredModel } from "@/lib/chatStore";
import type { Message } from "@/mocks/data";

export const Route = createFileRoute("/agent/$agentId")({
  ssr: false,
  validateSearch: (search: Record<string, unknown>): { taskDraft?: string } =>
    typeof search["taskDraft"] === "string" ? { taskDraft: search["taskDraft"] } : {},
  loader: async ({ params }) => {
    const agent = (await getAgents()).find((a) => a.id === params.agentId);
    if (!agent) throw notFound();
    return { agent };
  },
  head: ({ loaderData }) => ({
    meta: [
      { title: `${loaderData?.agent.name ?? "סוכן"} · Michael AI` },
      { name: "description", content: "שיחה ישירה עם סוכן AI על השרת" },
      { property: "og:title", content: `${loaderData?.agent.name ?? "סוכן"} · Michael AI` },
      { property: "og:description", content: "שיחה ישירה עם סוכן AI על השרת" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: AgentChat,
});

const noMessages: never[] = [];

function AgentChat() {
  const { agent } = Route.useLoaderData();
  const { taskDraft } = Route.useSearch();
  const Icon = agent.id === "hermes" ? Feather : Bot;
  const available = agent.status !== "offline";
  useEffect(() => { if (available) setStoredModel(agent.defaultModel); }, [agent.defaultModel, available]);

  // Continue the agent's last chat; a new one is created only on first send.
  const [session, setSession] = useState(() => ({ n: 0, chatId: getAgentLastChat(agent.id) }));
  useEffect(() => { setSession((s) => ({ n: s.n + 1, chatId: getAgentLastChat(agent.id) })); }, [agent.id]);
  const messages = useMemo(() => {
    const c = session.chatId ? getLocalChat(session.chatId) : undefined;
    return c ? (c.messages.filter((m) => m.role !== "system") as Message[]) : noMessages;
  }, [session]);
  const newChat = () => { setAgentLastChat(agent.id, undefined); setSession((s) => ({ n: s.n + 1, chatId: undefined })); };

  return (
    <div className="flex h-full min-h-0 flex-col">
    {agent.id === "hermes" && available && <HermesDailyLife />}
    {agent.id === "hermes" && available && <HermesLists />}
    <div className="min-h-0 flex-1">
    <ChatView
      key={`${agent.id}:${session.n}`}
      initialMessages={messages}
      initialModel={agent.defaultModel}
      notificationDraft={agent.id === "hermes" ? taskDraft : undefined}
      localChatId={session.chatId}
      onLocalChatCreated={(id) => setAgentLastChat(agent.id, id)}
      headerActions={available ? (
        <button type="button" onClick={newChat} aria-label="שיחה חדשה" title="שיחה חדשה" className="flex min-h-11 items-center gap-1 rounded-lg border border-border px-3 text-sm hover:bg-accent">
          <Plus className="size-4" /><span className="hidden sm:inline">שיחה חדשה</span>
        </button>
      ) : null}
      empty={available ? undefined : <p role="alert" className="py-20 text-center text-muted-foreground">{agent.name} אינו זמין כרגע</p>}
      placeholder={`כתוב הודעה ל־${agent.short}...`}
      title={
        <>
          <Icon className="hidden size-5 md:block" />
          <StatusDot status={agent.status} className="md:hidden" />
          <span className="truncate">{agent.name}</span>
          <span className="hidden rounded-full bg-success/15 px-2.5 py-0.5 text-xs font-normal text-success md:inline">{statusLabel[agent.status]}</span>
        </>
      }
    />
    </div>
    </div>
  );
}
