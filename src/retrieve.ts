import { type Db, type PageChunk, type SearchHit, pageChunks, searchChunks } from "./db.js";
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
 * minScore was measured with `npm run eval:retrieval`, not guessed. The best match scored at least
 * 0.811 for all 56 relevant questions, and between 0.737 and 0.831 for 10 unrelated ones. The ranges
 * overlap, so this only stops the clearly unrelated half; for the rest, the prompt makes Claude say
 * the docs don't cover it. The number belongs to multilingual-e5-small: measure again if it changes.
 */
export const DEFAULT_SELECT: SelectOptions = { limit: 8, perDocument: 2, minScore: 0.79 };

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

/** How many of the best-matching pages may be sent whole. */
const FULL_PAGES = 2;
/** Pages longer than this stay as fragments, which keeps the prompt small. */
const FULL_PAGE_CHARS = 8000;

/**
 * Replaces the fragments of the best pages with the whole page, if it is short. The passage that
 * looks most like a question is often a page's introduction, while the steps that answer it sit
 * further down and score lower.
 */
export async function expandTopPages(
  hits: SearchHit[],
  loadPage: (source: string, path: string) => Promise<PageChunk[]>,
): Promise<SearchHit[]> {
  const key = (h: PageChunk) => `${h.source}:${h.path}`;
  const top = [...new Map(hits.map((h) => [key(h), h])).values()].slice(0, FULL_PAGES);

  const expanded: SearchHit[] = [];
  const done = new Set<string>();
  for (const hit of top) {
    const page = await loadPage(hit.source, hit.path);
    if (page.reduce((sum, c) => sum + c.content.length, 0) > FULL_PAGE_CHARS) continue;
    const best = Math.max(...hits.filter((h) => key(h) === key(hit)).map((h) => h.score));
    expanded.push(...page.map((c) => ({ ...c, score: best })));
    done.add(key(hit));
  }
  return [...expanded, ...hits.filter((h) => !done.has(key(h)))];
}

export async function retrieve(
  db: Db,
  embedder: Embedder,
  question: string,
  options: SelectOptions = DEFAULT_SELECT,
): Promise<SearchHit[]> {
  const embedding = await embedder.embedQuery(question);
  const hits = selectHits(await searchChunks(db, embedding, CANDIDATES), options);
  return expandTopPages(hits, (source, path) => pageChunks(db, source, path));
}
