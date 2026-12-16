import { readFile } from "node:fs/promises";
import { loadConfig } from "./config.js";
import { checkIndex, connect, searchChunks } from "./db.js";
import { LocalEmbedder } from "./ingest/embed.js";
import { DEFAULT_SELECT, selectHits } from "./retrieve.js";

// Usage: npm run eval:retrieval [-- --verbose]
// Asks the same questions in four languages and checks that a page known to hold the answer is
// among the passages Claude would be given. Free: no model call.

const LANGUAGES = ["en", "fr", "es", "pt"] as const;

type Topic = { topic: string; expect: string[] } & Record<(typeof LANGUAGES)[number], string>;

async function main(): Promise<void> {
  const verbose = process.argv.includes("--verbose");
  const set = JSON.parse(await readFile("eval/retrieval.json", "utf8")) as {
    relevant: Topic[];
    unrelated: string[];
  };
  const config = loadConfig();
  const db = await connect(config.databaseUrl);
  const embedder = new LocalEmbedder(config.modelCacheDir);
  const search = async (q: string) => searchChunks(db, await embedder.embedQuery(q), 40);

  try {
    await checkIndex(db, embedder.model);
    console.log(`Model: ${embedder.model}, cut-off ${DEFAULT_SELECT.minScore}\n`);
    console.log("language  found  first  (right page among the 8 passages / in first place)");
    const bestScores: number[] = [];
    const misses: string[] = [];

    for (const language of LANGUAGES) {
      let found = 0;
      let first = 0;
      for (const topic of set.relevant) {
        const all = await search(topic[language]);
        bestScores.push(all[0]?.score ?? 0);
        const hits = selectHits(all);
        const rank = hits.findIndex((h) => topic.expect.some((e) => h.path.toLowerCase().includes(e)));
        if (rank >= 0) found += 1;
        else misses.push(`${language}: ${topic[language]}  -> ${hits[0]?.path ?? "nothing"}`);
        if (rank === 0) first += 1;
      }
      const n = set.relevant.length;
      console.log(`${language}        ${found}/${n}  ${first}/${n}`);
    }

    const unrelated: { q: string; score: number }[] = [];
    for (const q of set.unrelated) unrelated.push({ q, score: (await search(q))[0]?.score ?? 0 });
    unrelated.sort((a, b) => b.score - a.score);
    bestScores.sort((a, b) => a - b);

    const fmt = (n: number) => n.toFixed(3);
    console.log(`\nBest score, relevant questions:  lowest ${bestScores.slice(0, 5).map(fmt).join(" ")}`);
    console.log(`Best score, unrelated questions: highest ${unrelated.slice(0, 5).map((u) => fmt(u.score)).join(" ")}`);
    const stopped = unrelated.filter((u) => u.score < DEFAULT_SELECT.minScore).length;
    console.log(`Unrelated questions stopped by the cut-off: ${stopped}/${unrelated.length}`);

    if (verbose) {
      console.log(`\nMisses:\n  ${misses.join("\n  ") || "none"}`);
      console.log(`\nUnrelated:\n  ${unrelated.map((u) => `${fmt(u.score)} ${u.q}`).join("\n  ")}`);
    }
  } finally {
    await db.end();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
