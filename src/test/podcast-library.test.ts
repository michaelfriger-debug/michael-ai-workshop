import { describe, expect, it } from "vitest";
import { PODCAST_LIBRARY_MAX, episodeFileName, episodeText, upsertEpisode, type SavedEpisode } from "@/lib/podcastLibrary";

const ep = (id: string): SavedEpisode => ({ id, title: "t" + id, createdAt: 0, hosts: ["דניאל", "נועה"], dynamic: "classic", tone: "x", minutes: 3, lines: [{ host: 0, text: "שלום" }, { host: 1, text: "היי" }, { host: 0, text: "הערה", user: true }] });

describe("podcast library", () => {
  it("replaces same id and puts it first", () => {
    const l = upsertEpisode(upsertEpisode([ep("a")], ep("b")), { ...ep("a"), title: "new" });
    expect(l.map((e) => e.id)).toEqual(["a", "b"]);
    expect(l[0]!.title).toBe("new");
  });
  it("caps the list", () => {
    let l: SavedEpisode[] = [];
    for (let i = 0; i < PODCAST_LIBRARY_MAX + 5; i++) l = upsertEpisode(l, ep(String(i)));
    expect(l).toHaveLength(PODCAST_LIBRARY_MAX);
  });
  it("exports speakers including the listener", () => {
    const t = episodeText(ep("a"));
    expect(t).toContain("דניאל: שלום\nנועה: היי\nמיכאל: הערה");
    expect(t.startsWith("# ta")).toBe(true);
  });
  it("makes a safe file name", () => { expect(episodeFileName('a/b:"c"')).toBe("a b c.txt"); });
});
