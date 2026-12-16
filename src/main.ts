import Anthropic from "@anthropic-ai/sdk";
import { MODEL, answerQuestion } from "./answer.js";
import { loadConfig } from "./config.js";
import { checkIndex, connect } from "./db.js";
import { LocalEmbedder } from "./ingest/embed.js";
import { retrieve } from "./retrieve.js";
import { buildServer } from "./server.js";

/** A free call that fails now, with a useful message, rather than on someone's first question. */
async function checkClaude(client: Anthropic): Promise<void> {
  try {
    await client.models.retrieve(MODEL);
  } catch (err) {
    if (err instanceof Anthropic.APIConnectionError) {
      console.warn(`Could not reach the Claude API to check the sign-in: ${err.message}`);
      return;
    }
    throw new Error(
      `Claude API sign-in failed (${(err as Error).message}). ` +
        "Run `ant auth login`, or set ANTHROPIC_API_KEY in .env (see README).",
    );
  }
}

async function main(): Promise<void> {
  const config = loadConfig();

  // Reads ANTHROPIC_API_KEY, or the profile saved by `ant auth login`.
  const client = new Anthropic();
  await checkClaude(client);

  const db = await connect(config.databaseUrl);
  const embedder = new LocalEmbedder(config.modelCacheDir);
  await checkIndex(db, embedder.model);
  await embedder.embedQuery("warm up"); // load the model now, not during the first question

  const app = buildServer({
    logger: true,
    retrieve: (question) => retrieve(db, embedder, question),
    answer: (question, hits, signal) => answerQuestion(client, question, hits, signal),
    checkHealth: async () => {
      await db.query("SELECT 1");
    },
  });

  const shutdown = async () => {
    await app.close();
    await db.end();
    process.exit(0);
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);

  // Localhost only. There is no rate limit yet, and every question costs money (milestone 5).
  await app.listen({ host: "127.0.0.1", port: config.port });
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
