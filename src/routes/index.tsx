import { createFileRoute } from "@tanstack/react-router";
import { ChatView } from "@/components/app/ChatView";
import { HERMES_MODEL as defaultModel } from "@/lib/api";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "שיחה חדשה · Michael AI" },
      { name: "description", content: "פתח שיחה חדשה עם Hermes, OpenClaw או מודל לבחירתך." },
      { property: "og:title", content: "שיחה חדשה · Michael AI" },
      { property: "og:description", content: "פתח שיחה חדשה עם סוכני Michael AI." },
    ],
  }),
  component: NewChat,
});

const empty: never[] = [];

function NewChat() {
  return (
    <ChatView
      title="שיחה חדשה"
      initialModel={defaultModel}
      useStoredModel
      initialMessages={empty}
      empty={
        <div className="py-20 text-center">
          <h1 className="text-2xl font-bold">במה אפשר לעזור?</h1>
          <p className="mt-2 text-muted-foreground">כתוב @ כדי להוסיף הקשר של סביבת עבודה</p>
        </div>
      }
    />
  );
}
