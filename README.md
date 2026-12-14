# Minima Support Copilot

A support assistant for the [Minima](https://minima.global) blockchain. It answers questions from
the Minima docs and repositories, streams the answer, and cites the sources it used. When the docs
don't cover a question, it says so instead of guessing.

**Status:** milestone 1 of 5 done: the retrieval index.

| # | Milestone | State |
|---|---|---|
| 1 | Ingest: chunk the markdown, embed it, store it in Postgres + pgvector | done |
| 2 | `/ask` API: retrieve the best chunks, stream a cited answer from Claude | next |
| 3 | React chat UI with sources and thumbs up/down feedback | |
| 4 | Eval suite of real support questions, run in GitHub Actions | |
| 5 | Deploy, demo GIF | |

## How it works

```
markdown files ──discover──> chunk by heading ──embed (bge-small, local)──> Postgres + pgvector
                                                                                 │
question ──embed──> nearest chunks (cosine, HNSW index) ──> Claude (cited answer) ┘   (milestone 2)
```

- **Discover** (`src/ingest/discover.ts`): walks each source folder for `.md` / `.mdx`, skipping
  `node_modules`, `.git`, generated folders, empty files, files over 300 KB, and symlinks.
- **Chunk** (`src/ingest/chunk.ts`): splits along headings so each chunk is about one topic and
  keeps its heading path (`Install > Linux`). Long sections split at paragraph, then line, then
  word breaks, up to 1,500 characters. Headings inside code blocks are ignored. Chunks with almost
  no text are dropped.
- **Embed** (`src/ingest/embed.ts`): `bge-small-en-v1.5` (384 dimensions) running locally through
  Transformers.js. No API key, and no document text leaves the machine. The title and heading path
  are embedded with each chunk, so "run the command below" is still found by its topic.
- **Store** (`src/db.ts`, `db/schema.sql`): one row per document (with a SHA-256 of its text) and
  one per chunk, with an HNSW index for cosine search. Re-running ingest only re-embeds files that
  changed and deletes documents whose files are gone; each document is replaced in one transaction.

## Run it

Needs Node 22+ and Docker.

```bash
npm install
cp .env.example .env        # then set SOURCES to the folders you want indexed
npm run db:up               # Postgres 17 + pgvector, on 127.0.0.1:5433 only
npm run ingest              # first run downloads the embedding model (~130 MB)
npm run search -- "how do I back up my node?"
```

`npm run ingest -- --limit 5` embeds only five files (a quick trial); `--force` re-embeds everything.

## Tests

```bash
npm test          # Vitest: chunking, discovery, config parsing
npm run typecheck
```

## Stack

TypeScript · Node.js · PostgreSQL + pgvector · Transformers.js (ONNX) · Docker Compose · Vitest.
Coming next: Claude API (`@anthropic-ai/sdk`), React + Vite, Playwright, GitHub Actions.
