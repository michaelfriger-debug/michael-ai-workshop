import { useEffect, useMemo, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { ChatView } from "@/components/app/ChatView";
import { HERMES_MODEL as defaultModel } from "@/lib/api";
import { getLocalChat, getLocalChats } from "@/lib/chatStore";
import type { Message } from "@/mocks/data";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "שיחה חדשה · Michael AI" },
      { name: "description", content: "פתח שיחה חדשה עם Hermes, OpenClaw או מודל לבחירתך." },
      { property: "og:title", content: "שיחה חדשה · Michael AI" },
      { property: "og:description", content: "פתח שיחה חדשה עם סוכני Michael AI." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: NewChat,
});

const empty: never[] = [];
const DAY_MS = 24 * 60 * 60 * 1000;

// true only until the first visit to "/" after the page loads (open app / refresh).
// Later client-side visits to "/" (e.g. the "new chat" button) start a clean chat.
let firstVisit = true;

/** The most recently used chat that has messages, if it was used in the last 24 hours. */
function pickLastChatId(): string | undefined {
  let best: { id: string; t: number } | undefined;
  for (const c of getLocalChats()) {
    if (!c.messages.length) continue;
    const t = c.updatedAt ?? c.createdAt;
    if (!best || t > best.t) best = { id: c.id, t };
  }
  return best && Date.now() - best.t < DAY_MS ? best.id : undefined;
}

function NewChat() {
  const [startId, setStartId] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (!firstVisit) return;
    firstVisit = false;
    const id = pickLastChatId();
    if (id) setStartId(id);
  }, []);

  const initialMessages = useMemo<Message[]>(
    () => (startId ? ((getLocalChat(startId)?.messages ?? []) as unknown as Message[]) : empty),
    [startId],
  );

  return (
    <ChatView
      title="שיחה חדשה"
      initialModel={defaultModel}
      useStoredModel
      initialMessages={initialMessages}
      localChatId={startId}
      empty={
        <div className="py-20 text-center">
          <h1 className="text-2xl font-bold">במה אפשר לעזור?</h1>
          <p className="mt-2 text-muted-foreground">כתוב @ כדי להוסיף הקשר של סביבת עבודה</p>
        </div>
      }
    />
  );
}
