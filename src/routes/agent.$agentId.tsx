import { createFileRoute, notFound } from "@tanstack/react-router";
import { Bot, Feather } from "lucide-react";
import { ChatView } from "@/components/app/ChatView";
import { StatusDot, statusLabel } from "@/components/app/StatusDot";
import { useEffect } from "react";
import { getAgents } from "@/lib/api";
import { setStoredModel } from "@/lib/chatStore";

export const Route = createFileRoute("/agent/$agentId")({
  ssr: false,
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
    ],
  }),
  component: AgentChat,
});

const noMessages: never[] = [];

function AgentChat() {
  const { agent } = Route.useLoaderData();
  const Icon = agent.id === "hermes" ? Feather : Bot;
  const available = agent.status !== "offline";
  // legacy openHermesAgent()/openOpenClawAgent(): select the agent's model, persist it, open a new regular chat
  useEffect(() => { if (available) setStoredModel(agent.defaultModel); }, [agent.defaultModel, available]);
  return (
    <ChatView
      key={agent.id}
      initialMessages={noMessages}
      initialModel={agent.defaultModel}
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
  );
}
