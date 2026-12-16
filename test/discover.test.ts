import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseSources } from "../src/config.js";
import { MAX_FILE_BYTES, discoverMarkdown } from "../src/ingest/discover.js";

let root: string;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "copilot-discover-"));
  const files: Record<string, string> = {
    "README.md": "# hi",
    "docs/guide.MD": "# guide",
    "docs/page.mdx": "# page",
    "docs/notes.txt": "not markdown",
    "docs/empty.md": "",
    "node_modules/pkg/README.md": "# dependency",
    "docs/i18n/zh/guide.md": "# translated",
    "graphify-out/report.md": "# generated",
    ".git/info.md": "# git",
    "big.md": "x".repeat(MAX_FILE_BYTES + 1),
    "CHANGELOG.md": "# Changelog",
    "pkg/release-notes.md": "# Notes",
    "docs/changelog-guide.md": "# How we write changelogs",
  };
  for (const [path, text] of Object.entries(files)) {
    await mkdir(join(root, path, ".."), { recursive: true });
    await writeFile(join(root, path), text);
  }
  const outside = await mkdtemp(join(tmpdir(), "copilot-outside-"));
  await writeFile(join(outside, "secret.md"), "# outside");
  await symlink(outside, join(root, "linked"));
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("discoverMarkdown", () => {
  it("finds markdown files only, skipping generated folders, release notes, empty and oversized files, and symlinks", async () => {
    expect(await discoverMarkdown(root)).toEqual([
      "README.md",
      "docs/changelog-guide.md",
      "docs/guide.MD",
      "docs/page.mdx",
    ]);
  });
});

describe("parseSources", () => {
  it("parses name=path pairs", () => {
    expect(parseSources("a=/x, b=/y/z")).toEqual([
      { name: "a", root: "/x" },
      { name: "b", root: "/y/z" },
    ]);
  });

  it("rejects entries without a name or a path", () => {
    expect(() => parseSources("/just/a/path")).toThrow();
    expect(() => parseSources("name=")).toThrow();
  });
});
