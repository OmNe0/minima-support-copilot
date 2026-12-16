import Anthropic from "@anthropic-ai/sdk";
import Fastify, { type FastifyInstance } from "fastify";
import type { AnswerEvent } from "./answer.js";
import type { SearchHit } from "./db.js";

export interface ServerDeps {
  retrieve(question: string): Promise<SearchHit[]>;
  answer(question: string, hits: SearchHit[], signal: AbortSignal): AsyncIterable<AnswerEvent>;
  /** Throws if the database can't be reached. */
  checkHealth(): Promise<void>;
  logger?: boolean;
}

const askSchema = {
  body: {
    type: "object",
    required: ["question"],
    additionalProperties: false,
    properties: {
      // The pattern requires something other than spaces.
      question: { type: "string", minLength: 3, maxLength: 1000, pattern: "\\S" },
    },
  },
} as const;

/** What the user is told. Details stay in the server log: they can name hosts, keys or billing. */
export function publicError(err: unknown): { code: string; message: string } {
  if (err instanceof Anthropic.RateLimitError) {
    return { code: "busy", message: "Too many questions right now. Try again in a minute." };
  }
  if (err instanceof Anthropic.APIError) {
    return { code: "model_unavailable", message: "The assistant is unavailable right now. Try again later." };
  }
  return { code: "internal", message: "Something went wrong. Try again later." };
}

/** Builds the HTTP server. Everything it talks to is passed in, so tests need no database or API. */
export function buildServer(deps: ServerDeps): FastifyInstance {
  const app = Fastify({ logger: deps.logger ?? false, bodyLimit: 16 * 1024 });

  app.get("/health", async (request, reply) => {
    try {
      await deps.checkHealth();
      return { ok: true };
    } catch (err) {
      request.log.error(err);
      return reply.code(503).send({ ok: false });
    }
  });

  // Replies with Server-Sent Events: `text`, `citation`, then one `done` or `error`.
  app.post<{ Body: { question: string } }>("/ask", { schema: askSchema }, async (request, reply) => {
    const question = request.body.question.trim();

    // Retrieval runs before the stream opens, so a database failure is still a normal HTTP error.
    let hits: SearchHit[];
    try {
      hits = await deps.retrieve(question);
    } catch (err) {
      request.log.error(err);
      return reply.code(503).send({ error: publicError(err) });
    }

    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      "x-accel-buffering": "no", // tells nginx not to hold the stream back
    });

    // If the reader closes the page, stop generating: nobody will see the rest, and it costs money.
    const abort = new AbortController();
    res.on("close", () => abort.abort());

    const send = (event: string, data: unknown) => {
      if (!res.writableEnded && !res.destroyed) {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      }
    };

    try {
      for await (const { type, ...data } of deps.answer(question, hits, abort.signal)) {
        if (abort.signal.aborted) break;
        send(type, data);
      }
    } catch (err) {
      if (!abort.signal.aborted) {
        request.log.error(err);
        send("error", publicError(err));
      }
    } finally {
      res.end();
    }
  });

  return app;
}
