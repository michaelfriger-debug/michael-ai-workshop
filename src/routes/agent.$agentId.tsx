import { createFileRoute, notFound } from "@tanstack/react-router";
import { Bot, Feather } from "lucide-react";
import { ChatView } from "@/components/app/ChatView";
import { StatusDot, statusLabel } from "@/components/app/StatusDot";
import { agents, chats } from "@/mocks/data";

export const Route = createFileRoute("/agent/$agentId")({
  loader: ({ params }) => {
    const agent = agents.find((a) => a.id === params.agentId);
    if (!agent) throw notFound();
    return { agent, messages: chats.find((c) => c.agentId === agent.id)?.messages ?? [] };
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

function AgentChat() {
  const { agent, messages } = Route.useLoaderData();
  const Icon = agent.id === "hermes" ? Feather : Bot;
  return (
    <ChatView
      key={agent.id}
      initialMessages={messages}
      initialModel={agent.id === "openclaw" ? "anthropic/claude-sonnet" : agent.defaultModel}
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
