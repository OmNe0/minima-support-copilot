import { once } from "node:events";
import http from "node:http";
import type { AddressInfo } from "node:net";
import Anthropic from "@anthropic-ai/sdk";
import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { type ServerDeps, buildServer, publicError } from "../src/server.js";
import { hit } from "./helpers.js";

let app: FastifyInstance;

function build(overrides: Partial<ServerDeps> = {}): FastifyInstance {
  app = buildServer({
    retrieve: async () => [hit()],
    answer: async function* () {
      yield { type: "text", text: "line one\nline two" };
      yield { type: "done", outcome: "answered" };
    },
    checkHealth: async () => {},
    ...overrides,
  });
  return app;
}

afterEach(() => app.close());

const ask = (payload: object) => app.inject({ method: "POST", url: "/ask", payload });

describe("POST /ask", () => {
  it("streams the answer as server-sent events", async () => {
    build();
    const res = await ask({ question: "How do I back up?" });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain("text/event-stream");
    expect(res.body).toBe(
      'event: text\ndata: {"text":"line one\\nline two"}\n\n' +
        'event: done\ndata: {"outcome":"answered"}\n\n',
    );
  });

  it.each([{}, { question: "" }, { question: "     " }, { question: "x".repeat(1001) }])(
    "rejects an invalid body",
    async (payload) => {
      build();
      expect((await ask(payload)).statusCode).toBe(400);
    },
  );

  it("returns 503 without details when retrieval fails", async () => {
    build({ retrieve: () => Promise.reject(new Error("connect ECONNREFUSED 10.0.0.5")) });
    const res = await ask({ question: "How do I back up?" });
    expect(res.statusCode).toBe(503);
    expect(res.body).not.toContain("10.0.0.5");
  });

  it("sends an error event, without details, when the answer fails midway", async () => {
    build({
      answer: async function* () {
        yield { type: "text", text: "Start" };
        throw new Error("secret detail");
      },
    });
    const res = await ask({ question: "How do I back up?" });
    expect(res.body).toContain("event: text");
    expect(res.body).toContain("event: error");
    expect(res.body).not.toContain("secret detail");
  });

  it("stops generating when the reader disconnects", async () => {
    let aborted!: () => void;
    const sawAbort = new Promise<void>((resolve) => (aborted = resolve));
    build({
      answer: async function* (_question, _hits, signal) {
        yield { type: "text", text: "Start" };
        await once(signal, "abort");
        aborted();
      },
    });
    await app.listen({ host: "127.0.0.1", port: 0 });
    const { port } = app.server.address() as AddressInfo;
    const req = http.request({
      port,
      host: "127.0.0.1",
      path: "/ask",
      method: "POST",
      headers: { "content-type": "application/json" },
    });
    req.on("error", () => {});
    req.end(JSON.stringify({ question: "How do I back up?" }));
    const [res] = (await once(req, "response")) as [http.IncomingMessage];
    await once(res, "data");
    res.on("error", () => {});
    req.destroy();
    await sawAbort; // the test times out if the signal never fires
  });
});

describe("GET /health", () => {
  it("reports whether the database answers", async () => {
    build();
    expect((await app.inject("/health")).statusCode).toBe(200);
    await app.close();
    build({ checkHealth: () => Promise.reject(new Error("down")) });
    expect((await app.inject("/health")).statusCode).toBe(503);
  });
});

describe("publicError", () => {
  it("tells rate limits apart from other API failures", () => {
    build();
    const make = (status: number) => Anthropic.APIError.generate(status, {}, "internal text", new Headers());
    expect(publicError(make(429)).code).toBe("busy");
    expect(publicError(make(401))).toMatchObject({ code: "model_unavailable" });
    expect(publicError(make(401)).message).not.toContain("internal text");
  });
});
