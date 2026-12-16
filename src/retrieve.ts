import { type Db, type SearchHit, searchChunks } from "./db.js";
import type { Embedder } from "./ingest/embed.js";

export interface SelectOptions {
  /** How many chunks to hand to Claude. */
  limit: number;
  /** How many of those may come from one document. */
  perDocument: number;
  /** Chunks less similar than this are ignored. */
  minScore: number;
}

/**
 * minScore was measured, not guessed. Over 19 test questions, unrelated ones (recipes, sport)
 * peaked at 0.56 and the weakest relevant one, asked in French, at 0.62. Near misses such as
 * "how do I stake ETH?" reach 0.71, so no cut-off removes them: the prompt has to say "not covered".
 * These numbers belong to bge-small-en-v1.5. Measure again if the model changes.
 */
export const DEFAULT_SELECT: SelectOptions = { limit: 8, perDocument: 2, minScore: 0.57 };

/** Candidates fetched before the per-document cap is applied. */
const CANDIDATES = 40;

/**
 * Picks the chunks to answer from. Hits must arrive best first. The per-document cap stops one
 * long tutorial from filling every slot and hiding a second source.
 */
export function selectHits(hits: SearchHit[], options: SelectOptions = DEFAULT_SELECT): SearchHit[] {
  const perDocument = new Map<string, number>();
  const seenText = new Set<string>();
  const selected: SearchHit[] = [];

  for (const hit of hits) {
    if (selected.length >= options.limit) break;
    if (hit.score < options.minScore) continue;

    // The same page is often copied between repositories; a second copy adds nothing.
    const text = hit.content.replace(/\s+/g, " ").trim();
    if (seenText.has(text)) continue;

    const key = `${hit.source}:${hit.path}`;
    const used = perDocument.get(key) ?? 0;
    if (used >= options.perDocument) continue;

    perDocument.set(key, used + 1);
    seenText.add(text);
    selected.push(hit);
  }
  return selected;
}

export async function retrieve(
  db: Db,
  embedder: Embedder,
  question: string,
  options: SelectOptions = DEFAULT_SELECT,
): Promise<SearchHit[]> {
  const embedding = await embedder.embedQuery(question);
  return selectHits(await searchChunks(db, embedding, CANDIDATES), options);
}
