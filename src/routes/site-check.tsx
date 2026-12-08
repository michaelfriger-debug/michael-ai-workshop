import { createFileRoute } from "@tanstack/react-router";
import SiteCheck from "@/components/SiteCheck";

export const Route = createFileRoute("/site-check")({
  head: () => ({
    meta: [
      { title: "בדיקת אתר · Michael AI" },
      { name: "description", content: "בדיקת אתר במחשב ובטלפון והצגת ממצאים וצילומי מסך." },
      { property: "og:title", content: "בדיקת אתר · Michael AI" },
      { property: "og:description", content: "בדיקת אתר במחשב ובטלפון והצגת ממצאים וצילומי מסך." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: SiteCheck,
});
