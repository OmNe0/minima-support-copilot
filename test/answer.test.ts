import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { type AnswerEvent, NO_ANSWER, answerQuestion, buildMessages } from "../src/answer.js";
import { hit } from "./helpers.js";

type Json = Record<string, unknown>;

/**
 * A real SDK client whose network layer is replaced by a canned event stream, so these tests cover
 * the SDK's own parsing as well as ours.
 */
function fakeClient(events: Json[]) {
  const requests: Json[] = [];
  const client = new Anthropic({
    apiKey: "test",
    maxRetries: 0,
    fetch: async (_url, init) => {
      requests.push(JSON.parse(String(init?.body)) as Json);
      const body = events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
      return new Response(body, { headers: { "content-type": "text/event-stream" } });
    },
  });
  return { client, requests };
}

const start: Json = {
  type: "message_start",
  message: {
    id: "msg_1",
    type: "message",
    role: "assistant",
    model: "claude-opus-5-5",
    content: [],
    stop_reason: null,
    stop_sequence: null,
    usage: { input_tokens: 100, output_tokens: 1 },
  },
};
const blockStart = (index: number): Json => ({
  type: "content_block_start",
  index,
  content_block: { type: "text", text: "", citations: [] },
});
const text = (index: number, value: string): Json => ({
  type: "content_block_delta",
  index,
  delta: { type: "text_delta", text: value },
});
const cite = (index: number, resultIndex: number, quote: string): Json => ({
  type: "content_block_delta",
  index,
  delta: {
    type: "citations_delta",
    citation: {
      type: "search_result_location",
      search_result_index: resultIndex,
      source: "x",
      title: "x",
      cited_text: quote,
      start_block_index: 0,
      end_block_index: 1,
    },
  },
});
const blockStop = (index: number): Json => ({ type: "content_block_stop", index });
const end = (stopReason: string): Json[] => [
  {
    type: "message_delta",
    delta: { stop_reason: stopReason, stop_sequence: null },
    usage: { output_tokens: 42 },
  },
  { type: "message_stop" },
];

async function collect(events: AsyncIterable<AnswerEvent>): Promise<AnswerEvent[]> {
  const all: AnswerEvent[] = [];
  for await (const e of events) all.push(e);
  return all;
}

describe("buildMessages", () => {
  it("sends each hit as a citable search result, then the question", () => {
    const [message] = buildMessages("How?", [hit(), hit({ heading: "", path: "b.md" })]);
    expect(message!.content).toMatchObject([
      {
        type: "search_result",
        source: "minima:docs/backup.md",
        title: "Backup > Create a backup",
        citations: { enabled: true },
      },
      { type: "search_result", source: "minima:b.md", title: "Backup" },
      { type: "text", text: "How?" },
    ]);
  });
});

describe("answerQuestion", () => {
  it("doesn't call the model when nothing relevant was found", async () => {
    const { client, requests } = fakeClient([]);
    expect(await collect(answerQuestion(client, "Pizza?", []))).toEqual([
      { type: "text", text: NO_ANSWER },
      { type: "done", outcome: "no_sources" },
    ]);
    expect(requests).toHaveLength(0);
  });

  it("numbers sources in the order they are first cited and reuses the number", async () => {
    const hits = [hit({ path: "a.md" }), hit({ path: "b.md" })];
    const { client } = fakeClient([
      start,
      blockStart(0),
      text(0, "First."),
      cite(0, 1, "quote b"),
      blockStop(0),
      blockStart(1),
      text(1, " Second."),
      cite(1, 0, "quote a"),
      cite(1, 1, "quote b"),
      blockStop(1),
      ...end("end_turn"),
    ]);
    const events = await collect(answerQuestion(client, "How?", hits));
    const citations = events.flatMap((e) => (e.type === "citation" ? [[e.source.n, e.source.path]] : []));
    expect(citations).toEqual([
      [1, "b.md"],
      [2, "a.md"],
      [1, "b.md"],
    ]);
    expect(events.map((e) => e.type)).toEqual(["text", "citation", "text", "citation", "citation", "done"]);
    expect(events.at(-1)).toEqual({
      type: "done",
      outcome: "answered",
      usage: { inputTokens: 100, outputTokens: 42 },
    });
  });

  it("places a citation after its text even though the API sends it first, once per block", async () => {
    const { client } = fakeClient([
      start,
      blockStart(0),
      text(0, "Intro. "),
      blockStop(0),
      blockStart(1),
      cite(1, 0, "quote"),
      cite(1, 0, "quote"),
      text(1, "Run "),
      text(1, "backup."),
      blockStop(1),
      ...end("end_turn"),
    ]);
    const events = await collect(answerQuestion(client, "How?", [hit()]));
    expect(events.map((e) => (e.type === "text" ? e.text : e.type))).toEqual([
      "Intro. ",
      "Run ",
      "backup.",
      "citation",
      "done",
    ]);
  });

  it("ignores a citation that points at a result we never sent", async () => {
    const { client } = fakeClient([
      start,
      blockStart(0),
      text(0, "Hi."),
      cite(0, 9, "?"),
      blockStop(0),
      ...end("end_turn"),
    ]);
    const events = await collect(answerQuestion(client, "How?", [hit()]));
    expect(events.map((e) => e.type)).toEqual(["text", "done"]);
  });

  it.each([
    ["refusal", "refused"],
    ["max_tokens", "truncated"],
  ])("reports stop reason %s as %s", async (stopReason, outcome) => {
    const { client } = fakeClient([start, blockStart(0), text(0, "Par"), blockStop(0), ...end(stopReason)]);
    const events = await collect(answerQuestion(client, "How?", [hit()]));
    expect(events.at(-1)).toMatchObject({ type: "done", outcome });
  });
});
