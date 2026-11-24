import { createFileRoute, notFound } from "@tanstack/react-router";
import { ChatView } from "@/components/app/ChatView";
import { findMockChat, getWorkspaceChatList } from "@/lib/api";
import { getLocalChat, getStoredModel } from "@/lib/chatStore";
import type { Message } from "@/mocks/data";

export const Route = createFileRoute("/chat/$chatId")({
  ssr: false,
  validateSearch: (s: Record<string, unknown>): { w?: string } => (typeof s["w"] === "string" ? { w: s["w"] } : {}),
  loaderDeps: ({ search }) => ({ w: search.w }),
  loader: async ({ params, deps }) => {
    // Workspace chat (server)
    if (deps.w) {
      const c = (await getWorkspaceChatList(deps.w)).find((x) => x.id === params.chatId);
      if (!c) throw notFound();
      return { id: c.id, title: c.title, messages: c.messages, model: c.model || getStoredModel(), workspaceId: deps.w, local: false };
    }
    // Regular chat (localStorage "michael-ai-chats-v2")
    const local = getLocalChat(params.chatId);
    if (local) {
      const messages = local.messages.filter((m) => m.role !== "system") as Message[];
      return { id: local.id, title: local.title, messages, model: getStoredModel(), workspaceId: undefined, local: true };
    }
    const m = findMockChat(params.chatId);
    if (!m) throw notFound();
    return { id: m.id, title: m.title, messages: m.messages, model: m.model, workspaceId: m.workspaceId, local: false };
  },
  head: ({ loaderData }) => ({
    meta: [
      { title: `${loaderData?.title ?? "שיחה"} · Michael AI` },
      { name: "description", content: "שיחה שמורה ב־Michael AI" },
      { property: "og:title", content: `${loaderData?.title ?? "שיחה"} · Michael AI` },
      { property: "og:description", content: "שיחה שמורה ב־Michael AI" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ChatPage,
});

function ChatPage() {
  const chat = Route.useLoaderData();
  return (
    <ChatView
      key={chat.id}
      title={<span className="truncate">{chat.title}</span>}
      initialMessages={chat.messages}
      initialModel={chat.model}
      useStoredModel={chat.local}
      workspaceId={chat.workspaceId}
      chatId={chat.workspaceId ? chat.id : undefined}
      localChatId={chat.local ? chat.id : undefined}
    />
  );
}
