import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { PageHeader } from "@/components/app/PageHeader";
import { Btn, Card, inputCls } from "@/components/app/ui";

export const Route = createFileRoute("/w/new")({
  head: () => ({
    meta: [
      { title: "סביבה חדשה · Michael AI" },
      { name: "description", content: "יצירת סביבת עבודה חדשה" },
      { property: "og:title", content: "סביבה חדשה · Michael AI" },
      { property: "og:description", content: "יצירת סביבת עבודה חדשה" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: NewWorkspace,
});

function NewWorkspace() {
  const [name, setName] = useState("");
  const nav = useNavigate();
  return (
    <>
      <PageHeader title="סביבה חדשה" />
      <div className="mx-auto w-full max-w-lg p-4 md:p-8">
        <Card title="פרטי הסביבה">
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); nav({ to: "/w/$workspaceId", params: { workspaceId: "droppy" } }); }}>
            <label className="block text-sm">שם<input className={inputCls + " mt-1"} value={name} onChange={(e) => setName(e.target.value)} placeholder="לדוגמה: Droppy" /></label>
            <Btn variant="primary" disabled={!name.trim()} className="w-full">צור סביבה (דמו)</Btn>
          </form>
        </Card>
      </div>
    </>
  );
}
