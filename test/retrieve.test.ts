import { describe, expect, it } from "vitest";
import { expandTopPages, selectHits } from "../src/retrieve.js";
import { hit } from "./helpers.js";

const options = { limit: 3, perDocument: 2, minScore: 0.5 };

describe("selectHits", () => {
  it("caps how many chunks one document contributes", () => {
    const hits = [
      hit({ path: "a.md", content: "a1" }),
      hit({ path: "a.md", content: "a2" }),
      hit({ path: "a.md", content: "a3" }),
      hit({ path: "b.md", content: "b1" }),
    ];
    expect(selectHits(hits, options).map((h) => h.content)).toEqual(["a1", "a2", "b1"]);
  });

  it("treats the same path in two sources as two documents", () => {
    const hits = [
      hit({ source: "minima", content: "1" }),
      hit({ source: "minima", content: "2" }),
      hit({ source: "classic", content: "3" }),
    ];
    expect(selectHits(hits, options)).toHaveLength(3);
  });

  it("drops weak matches", () => {
    const hits = [hit({ content: "good", score: 0.5 }), hit({ content: "weak", score: 0.49 })];
    expect(selectHits(hits, options).map((h) => h.content)).toEqual(["good"]);
  });

  it("skips a copy of text it already has, ignoring whitespace", () => {
    const hits = [hit({ path: "a.md", content: "same text" }), hit({ path: "b.md", content: "same\n text " })];
    expect(selectHits(hits, options).map((h) => h.path)).toEqual(["a.md"]);
  });

  it("stops at the limit, keeping the best first", () => {
    const hits = [1, 2, 3, 4].map((i) => hit({ path: `${i}.md`, content: `${i}` }));
    expect(selectHits(hits, options).map((h) => h.path)).toEqual(["1.md", "2.md", "3.md"]);
  });
});

describe("expandTopPages", () => {
  const pages: Record<string, string[]> = {
    "a.md": ["a intro", "a steps", "a tips"],
    "b.md": ["x".repeat(9000), "b end"],
    "c.md": ["c1", "c2"],
  };
  const load = async (source: string, path: string) =>
    pages[path]!.map((content) => ({ source, path, title: path, heading: "", content }));
  const run = (hits: Parameters<typeof expandTopPages>[0]) => expandTopPages(hits, load);

  it("sends a short page whole, in reading order, without repeating its fragments", async () => {
    const result = await run([
      hit({ path: "a.md", content: "a tips", score: 0.9 }),
      hit({ path: "a.md", content: "a intro", score: 0.8 }),
    ]);
    expect(result.map((h) => h.content)).toEqual(["a intro", "a steps", "a tips"]);
    expect(result.every((h) => h.score === 0.9)).toBe(true);
  });

  it("keeps fragments of long pages, and of pages after the best two", async () => {
    const result = await run([
      hit({ path: "b.md", content: "b end" }),
      hit({ path: "a.md", content: "a tips" }),
      hit({ path: "c.md", content: "c2" }),
    ]);
    expect(result.map((h) => h.content)).toEqual(["a intro", "a steps", "a tips", "b end", "c2"]);
  });

  it("returns nothing for no hits", async () => {
    expect(await run([])).toEqual([]);
  });
});
