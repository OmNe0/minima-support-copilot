import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";
import { loadConfig } from "../config.js";
import { connect, counts, deleteMissing, migrate, replaceDocument, storedHashes } from "../db.js";
import { chunkMarkdown, embeddingText } from "./chunk.js";
import { discoverMarkdown } from "./discover.js";
import { LocalEmbedder } from "./embed.js";

const EMBED_BATCH = 32;

async function main(): Promise<void> {
  const { values: args } = parseArgs({
    options: {
      force: { type: "boolean", default: false }, // re-embed files even if unchanged
      limit: { type: "string" }, // only process the first N changed files (quick trial runs)
    },
  });
  const limit = args.limit ? Number(args.limit) : Infinity;

  const config = loadConfig();
  const db = await connect(config.databaseUrl);
  await migrate(db);
  const embedder = new LocalEmbedder(config.modelCacheDir);
  const started = Date.now();
  let processed = 0;
  let chunkTotal = 0;

  try {
    for (const source of config.sources) {
      const paths = await discoverMarkdown(source.root);
      const known = args.force ? new Map<string, string>() : await storedHashes(db, source.name, embedder.model);

      // Hash every file; only new or edited ones need re-embedding.
      const changed: { path: string; text: string; sha256: string }[] = [];
      for (const path of paths) {
        const text = await readFile(join(source.root, path), "utf8");
        const sha256 = createHash("sha256").update(text).digest("hex");
        if (known.get(path) !== sha256) changed.push({ path, text, sha256 });
      }

      // A limited trial run must not delete documents it simply didn't get to.
      const removed = Number.isFinite(limit) ? 0 : await deleteMissing(db, source.name, paths);
      console.log(
        `[${source.name}] ${paths.length} files, ${changed.length} new or changed, ${removed} removed`,
      );

      for (const file of changed) {
        if (processed >= limit) break;
        const { title, chunks } = chunkMarkdown(file.text, basename(file.path).replace(/\.mdx?$/i, ""));

        const embeddings: number[][] = [];
        for (let i = 0; i < chunks.length; i += EMBED_BATCH) {
          const batch = chunks.slice(i, i + EMBED_BATCH).map((c) => embeddingText(title, c));
          embeddings.push(...(await embedder.embedDocuments(batch)));
        }

        await replaceDocument(
          db,
          { source: source.name, path: file.path, title, sha256: file.sha256, model: embedder.model },
          chunks.map((c, i) => ({ ...c, embedding: embeddings[i]! })),
        );
        processed += 1;
        chunkTotal += chunks.length;
        if (processed % 25 === 0) console.log(`  ${processed} files, ${chunkTotal} chunks...`);
      }
    }

    const totals = await counts(db);
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    console.log(
      `Done in ${seconds}s: embedded ${processed} files (${chunkTotal} chunks). ` +
        `Index now holds ${totals.documents} documents, ${totals.chunks} chunks.`,
    );
  } finally {
    await db.end();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
