import { describe, expect, it } from "vitest";
import { chunkMarkdown, embeddingText } from "../src/ingest/chunk.js";

// Default filler has enough letters (>= 40) to pass the "drop tiny chunks" rule even for 1-letter words.
const filler = (word: string, n = Math.max(12, Math.ceil(48 / word.length))) => Array(n).fill(word).join(" ");

describe("chunkMarkdown", () => {
  it("takes the title from the first H1 and keeps it out of heading paths", () => {
    const md = `# Node guide\n\n## Install\n\n${filler("install")}\n\n### Linux\n\n${filler("linux")}`;
    const doc = chunkMarkdown(md, "fallback");
    expect(doc.title).toBe("Node guide");
    expect(doc.chunks.map((c) => c.heading)).toEqual(["Install", "Install > Linux"]);
  });

  it("falls back to the file name when there is no H1", () => {
    const doc = chunkMarkdown(`## Only a section\n\n${filler("text")}`, "readme");
    expect(doc.title).toBe("readme");
  });

  it("pops the heading stack when a section of the same or higher level starts", () => {
    const md = `## A\n\n${filler("a")}\n\n### A1\n\n${filler("b")}\n\n## B\n\n${filler("c")}`;
    expect(chunkMarkdown(md, "t").chunks.map((c) => c.heading)).toEqual(["A", "A > A1", "B"]);
  });

  it("ignores # lines inside fenced code blocks", () => {
    const md = `## Setup\n\n\`\`\`bash\n# not a heading\necho ${filler("hi")}\n\`\`\`\n`;
    const doc = chunkMarkdown(md, "t");
    expect(doc.chunks).toHaveLength(1);
    expect(doc.chunks[0]!.heading).toBe("Setup");
    expect(doc.chunks[0]!.content).toContain("# not a heading");
  });

  it("strips YAML front matter and takes the page title from it", () => {
    const md = `---\ntitle: "Backup your wallet"\nsidebar: 2\n---\n## Steps\n\n${filler("body")}`;
    const doc = chunkMarkdown(md, "backup-your-wallet");
    expect(doc.title).toBe("Backup your wallet");
    expect(doc.chunks[0]!.content).not.toContain("sidebar");
  });

  it("uses the H1 when front matter has no title", () => {
    const md = `---\nsidebar: 2\n---\n# Real title\n\n${filler("body")}`;
    expect(chunkMarkdown(md, "t").title).toBe("Real title");
  });

  it("cleans links and emphasis out of headings", () => {
    const md = `## [Install](./install.md) **now**\n\n${filler("x")}`;
    expect(chunkMarkdown(md, "t").chunks[0]!.heading).toBe("Install now");
  });

  it("splits a long section into chunks no longer than maxChars", () => {
    const paras = Array.from({ length: 30 }, (_, i) => `Paragraph ${i} ${filler("word", 20)}`);
    const doc = chunkMarkdown(`## Long\n\n${paras.join("\n\n")}`, "t", { maxChars: 500 });
    expect(doc.chunks.length).toBeGreaterThan(1);
    for (const c of doc.chunks) {
      expect(c.content.length).toBeLessThanOrEqual(500);
      expect(c.heading).toBe("Long");
    }
    // Nothing is lost: every paragraph number appears in some chunk.
    const all = doc.chunks.map((c) => c.content).join("\n");
    for (let i = 0; i < 30; i++) expect(all).toContain(`Paragraph ${i} `);
  });

  it("splits a single paragraph that is longer than maxChars", () => {
    const doc = chunkMarkdown(`## Wall\n\n${filler("abcdefgh", 300)}`, "t", { maxChars: 400 });
    expect(doc.chunks.length).toBeGreaterThan(5);
    for (const c of doc.chunks) expect(c.content.length).toBeLessThanOrEqual(400);
  });

  it("drops chunks with too little text to be useful", () => {
    const md = `## Empty\n\n---\n\n## Links\n\n[x](y)\n\n## Real\n\n${filler("content")}`;
    expect(chunkMarkdown(md, "t").chunks.map((c) => c.heading)).toEqual(["Real"]);
  });

  it("handles Windows line endings", () => {
    const md = `# T\r\n\r\n## S\r\n\r\n${filler("x")}\r\n`;
    expect(chunkMarkdown(md, "f").chunks[0]!.heading).toBe("S");
  });
});

describe("embeddingText", () => {
  it("prefixes the title and heading path", () => {
    expect(embeddingText("Guide", { heading: "Install", content: "Run it." })).toBe(
      "Guide > Install\n\nRun it.",
    );
    expect(embeddingText("Guide", { heading: "", content: "Intro." })).toBe("Guide\n\nIntro.");
  });
});
