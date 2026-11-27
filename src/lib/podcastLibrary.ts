import type { PodcastDynamic, PodcastLine } from "./podcast";

export const PODCAST_LIBRARY_KEY = "michael-ai-podcasts";
export const PODCAST_LIBRARY_MAX = 50;

export interface SavedEpisode {
  id: string; title: string; createdAt: number; hosts: [string, string];
  dynamic: PodcastDynamic; tone: string; minutes: number; lines: PodcastLine[];
}

export function loadEpisodes(): SavedEpisode[] {
  try { const v = JSON.parse(localStorage.getItem(PODCAST_LIBRARY_KEY) ?? "[]"); return Array.isArray(v) ? v : []; } catch { return []; }
}

/** Insert or replace by id, newest first, capped. */
export function upsertEpisode(list: SavedEpisode[], ep: SavedEpisode): SavedEpisode[] {
  return [ep, ...list.filter((e) => e.id !== ep.id)].slice(0, PODCAST_LIBRARY_MAX);
}

export function saveEpisodes(list: SavedEpisode[]) {
  try { localStorage.setItem(PODCAST_LIBRARY_KEY, JSON.stringify(list)); } catch { /* quota */ }
}

export function episodeText(ep: Pick<SavedEpisode, "title" | "createdAt" | "hosts" | "minutes" | "lines">, dynamicLabel = ""): string {
  const date = new Date(ep.createdAt).toLocaleString("he-IL", { timeZone: "Asia/Jerusalem" });
  const head = [`# ${ep.title}`, `תאריך: ${date}`, `מנחים: ${ep.hosts.join(" ו")}${dynamicLabel ? ` · ${dynamicLabel}` : ""}`, `אורך משוער: כ־${ep.minutes} דק׳`, ""];
  return [...head, ...ep.lines.map((l) => `${l.user ? "מיכאל" : ep.hosts[l.host]}: ${l.text}`)].join("\n");
}

export function episodeFileName(title: string): string {
  return `${title.replace(/[\\/:*?"<>|\n]+/g, " ").trim().slice(0, 50) || "podcast"}.txt`;
}
