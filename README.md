# Minima Support Copilot

A support assistant for the [Minima](https://minima.global) blockchain. It answers questions from
the Minima docs and repositories, streams the answer, and cites the sources it used. When the docs
don't cover a question, it says so instead of guessing.

**Status:** milestone 2 of 5 done: the `/ask` API answers real questions with cited sources.

| # | Milestone | State |
|---|---|---|
| 1 | Ingest: chunk the markdown, embed it, store it in Postgres + pgvector | done |
| 2 | `/ask` API: retrieve the best chunks, stream a cited answer from Claude | done |
| 3 | React chat UI with sources and thumbs up/down feedback | next |
| 4 | Eval suite of real support questions, run in GitHub Actions | |
| 5 | Deploy, demo GIF | |

## How it works

```
markdown files ──discover──> chunk by heading ──embed (e5-small, local)──> Postgres + pgvector
                                                                                 │
question ──embed──> nearest chunks (cosine, HNSW index) ──> Claude (cited answer) ┘
```

- **Discover** (`src/ingest/discover.ts`): walks each source folder for `.md` / `.mdx`, skipping
  `node_modules`, `.git`, generated folders, translated copies (`i18n`), empty files, files over 300 KB, and symlinks.
- **Chunk** (`src/ingest/chunk.ts`): splits along headings so each chunk is about one topic and
  keeps its heading path (`Install > Linux`). Long sections split at paragraph, then line, then
  word breaks, up to 1,500 characters. Headings inside code blocks are ignored. Chunks with almost
  no text are dropped.
- **Embed** (`src/ingest/embed.ts`): `multilingual-e5-small` (384 dimensions) running locally through
  Transformers.js, so a question in French finds an English page. No API key, and no document text leaves the machine. The title and heading path
  are embedded with each chunk, so "run the command below" is still found by its topic.
- **Store** (`src/db.ts`, `db/schema.sql`): one row per document (with a SHA-256 of its text) and
  one per chunk, with an HNSW index for cosine search. Re-running ingest only re-embeds files that
  changed (or that another model embedded) and deletes documents whose files are gone; each document is replaced in one transaction.
- **Retrieve** (`src/retrieve.ts`): takes the 40 nearest chunks and keeps the best 8, at most two
  per document, without duplicates or matches below 0.79 similarity (a measured cut-off). If one of the two best
  pages is short, Claude gets the whole page, so steps aren't cut off from their introduction.
- **Answer** (`src/answer.ts`): sends each chunk to Claude Opus 5.5 as a citable search result, so
  citations come from the API rather than from text the model typed. If nothing relevant was found,
  it says so without calling the model.
- **Serve** (`src/server.ts`): Fastify, streaming Server-Sent Events. It stops generating when the
  reader disconnects, and never sends internal error details to the client.

## The API

`POST /ask` with `{"question": "..."}` (3 to 1,000 characters) replies with a stream of events:

| Event | Data |
|---|---|
| `text` | `{text}`: the next piece of the answer |
| `citation` | `{source: {n, title, heading, source, path}, quote}`: supports the text just before it |
| `done` | `{outcome, usage}`: `answered`, `no_sources`, `refused` or `truncated` |
| `error` | `{code, message}`: safe to show to the user |

`GET /health` returns 200 when the database answers, 503 when it doesn't.

## Search quality

`npm run eval:retrieval` asks 14 questions in four languages (56 in all) and checks whether a page
known to hold the answer is among those Claude gets. It calls no paid API.

| Right page found | English | French | Spanish | Portuguese | Total |
|---|---|---|---|---|---|
| Before: `bge-small-en-v1.5` | 14/14 | 4/14 | 3/14 | 7/14 | 28/56 |
| Now: `multilingual-e5-small` + page titles | 14/14 | 14/14 | 13/14 | 12/14 | 53/56 |

The test set is small and checks pages, not whether the exact passage was found.

## Known limits

- The similarity cut-off only stops clearly unrelated questions (5 of 10 in the test). The rest reach
  Claude, which says the docs don't cover them.
- The fixed "nothing found" reply is in English, whatever the language of the question.
- No rate limit yet, so the server listens on localhost only.
- Each question stands alone; there is no conversation memory.

## Run it

Needs Node 22+ and Docker.

```bash
npm install
cp .env.example .env        # then set SOURCES to the folders you want indexed
npm run db:up               # Postgres 17 + pgvector, on 127.0.0.1:5433 only
npm run ingest              # first run downloads the embedding model (~470 MB)
npm run search -- "how do I back up my node?"
```

To run the API, sign in to the Claude API once with `ant auth login`
(`brew install anthropics/tap/ant`), or put an `ANTHROPIC_API_KEY` in `.env`. Then:

```bash
npm run dev
curl -N localhost:8787/ask -H 'content-type: application/json' -d '{"question":"How do I back up my node?"}'
```

Keep the project out of iCloud-synced folders such as Desktop: macOS moves `node_modules` files to
the cloud and every command then waits for downloads.

`npm run ingest -- --limit 5` embeds only five files (a quick trial); `--force` re-embeds everything.

## Tests

```bash
npm test          # Vitest: no database, network or API key needed
npm run typecheck
```

## Stack

TypeScript · Node.js · Fastify · Claude API (`@anthropic-ai/sdk`) · PostgreSQL + pgvector · Transformers.js (ONNX) · Docker Compose · Vitest.
Coming next: React + Vite, Playwright, GitHub Actions.
