import { readdir, stat } from "node:fs/promises";
import { join, relative, sep } from "node:path";

/** Folders that never hold docs worth answering from. */
const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  "graphify-out",
  "dist",
  "build",
  "vendor",
  ".next",
  "coverage",
  // Translated copies. Search works across languages, so they only crowd out other pages.
  "i18n",
]);

const EXTENSIONS = [".md", ".mdx"];

/**
 * Release notes mention every feature in passing ("fixed backup restore"), so they rank high for
 * support questions without ever explaining anything. Found by testing real questions.
 */
const SKIP_FILE = /^(changelog|changes|history|release[-_]?notes)(\.|$)/i;

/** Files above this size are generated dumps (changelogs, API exports), not prose. */
export const MAX_FILE_BYTES = 300_000;

/**
 * Lists markdown files under root, as forward-slash paths relative to root, sorted.
 * Symlinks are not followed, so a link can't pull in files from outside the source folder.
 */
export async function discoverMarkdown(root: string): Promise<string[]> {
  const found: string[] = [];

  async function walk(dir: string): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) await walk(full);
      } else if (entry.isFile()) {
        const lower = entry.name.toLowerCase();
        if (!EXTENSIONS.some((ext) => lower.endsWith(ext))) continue;
        if (SKIP_FILE.test(entry.name)) continue;
        const { size } = await stat(full);
        if (size === 0 || size > MAX_FILE_BYTES) continue;
        found.push(relative(root, full).split(sep).join("/"));
      }
    }
  }

  await walk(root);
  return found.sort();
}
