-- Runs once, the first time the database container starts.
CREATE EXTENSION IF NOT EXISTS vector;

-- One row per source file. sha256 lets ingest skip files that have not changed.
CREATE TABLE IF NOT EXISTS documents (
  id          BIGSERIAL PRIMARY KEY,
  source      TEXT        NOT NULL,          -- which source folder it came from
  path        TEXT        NOT NULL,          -- path relative to that folder
  title       TEXT        NOT NULL,
  sha256      TEXT        NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (source, path)
);

-- One row per chunk. 384 dimensions = bge-small-en-v1.5.
CREATE TABLE IF NOT EXISTS chunks (
  id           BIGSERIAL PRIMARY KEY,
  document_id  BIGINT  NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  idx          INT     NOT NULL,             -- order of the chunk inside its document
  heading      TEXT    NOT NULL,             -- heading path, e.g. "Install > Linux"
  content      TEXT    NOT NULL,
  embedding    vector(384) NOT NULL,
  UNIQUE (document_id, idx)
);

-- Approximate nearest-neighbour index for cosine distance.
CREATE INDEX IF NOT EXISTS chunks_embedding_hnsw
  ON chunks USING hnsw (embedding vector_cosine_ops);
