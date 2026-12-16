import type { SearchHit } from "../src/db.js";

export function hit(overrides: Partial<SearchHit> = {}): SearchHit {
  return {
    source: "minima",
    path: "docs/backup.md",
    title: "Backup",
    heading: "Create a backup",
    content: "Run the backup command.",
    score: 0.8,
    ...overrides,
  };
}
