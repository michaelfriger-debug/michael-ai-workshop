import { createFileRoute, notFound } from "@tanstack/react-router";
import { ChatView } from "@/components/app/ChatView";
import { findChat } from "@/mocks/data";

export const Route = createFileRoute("/chat/$chatId")({
  loader: ({ params }) => {
    const chat = findChat(params.chatId);
    if (!chat) throw notFound();
    return chat;
  },
  head: ({ loaderData }) => ({
    meta: [
      { title: `${loaderData?.title ?? "שיחה"} · Michael AI` },
      { name: "description", content: "שיחה שמורה ב־Michael AI" },
      { property: "og:title", content: `${loaderData?.title ?? "שיחה"} · Michael AI` },
      { property: "og:description", content: "שיחה שמורה ב־Michael AI" },
    ],
  }),
  component: ChatPage,
});

function ChatPage() {
  const chat = Route.useLoaderData();
  return <ChatView key={chat.id} title={<span className="truncate">{chat.title}</span>} initialMessages={chat.messages} initialModel={chat.model} workspaceId={chat.workspaceId} chatId={chat.workspaceId ? chat.id : undefined} />;
}
