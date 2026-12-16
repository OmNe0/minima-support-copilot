import { loadConfig } from "./config.js";
import { checkIndex, connect, searchChunks } from "./db.js";
import { LocalEmbedder } from "./ingest/embed.js";

// Usage: npm run search -- "how do I back up my node?"
// Prints the closest chunks, to check retrieval quality before any LLM is involved.
async function main(): Promise<void> {
  const query = process.argv.slice(2).join(" ").trim();
  if (!query) {
    console.error('Usage: npm run search -- "your question"');
    process.exit(1);
  }

  const config = loadConfig();
  const db = await connect(config.databaseUrl);
  try {
    const embedder = new LocalEmbedder(config.modelCacheDir);
    await checkIndex(db, embedder.model);
    const hits = await searchChunks(db, await embedder.embedQuery(query), 5);
    for (const [i, hit] of hits.entries()) {
      const where = hit.heading ? `${hit.title} > ${hit.heading}` : hit.title;
      const snippet = hit.content.replace(/\s+/g, " ").slice(0, 220);
      console.log(`\n${i + 1}. [${hit.score.toFixed(3)}] ${where}\n   ${hit.source}:${hit.path}\n   ${snippet}`);
    }
  } finally {
    await db.end();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
