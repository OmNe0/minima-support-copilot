import { readFile } from "node:fs/promises";
import pg from "pg";
import pgvector from "pgvector/pg";

export type Db = pg.Pool;

export async function connect(databaseUrl: string): Promise<Db> {
  // Vectors are only ever written (pgvector.toSql) and compared inside SQL, never read back,
  // so no custom type parser is needed on the connection.
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 4 });
  // Fail fast with a clear message if the database is not up.
  try {
    await pool.query("SELECT 1");
  } catch (err) {
    await pool.end();
    throw new Error(`Cannot reach the database (${(err as Error).message}). Is it running? Try: npm run db:up`);
  }
  return pool;
}

/** Creates missing tables and columns. */
export async function migrate(db: Db): Promise<void> {
  await db.query(await readFile(new URL("../db/schema.sql", import.meta.url), "utf8"));
}

/** Throws unless every document was embedded by this model: a mixed index returns nonsense. */
export async function checkIndex(db: Db, model: string): Promise<void> {
  const { rows } = await db.query<{ total: number; stale: number }>(
    `SELECT count(*)::int AS total, (count(*) FILTER (WHERE model <> $1))::int AS stale FROM documents`,
    [model],
  );
  const { total, stale } = rows[0]!;
  if (total === 0) throw new Error("The index is empty. Run: npm run ingest");
  if (stale > 0) {
    throw new Error(`${stale} of ${total} documents were embedded by another model. Run: npm run ingest`);
  }
}

/** path -> sha256 for the stored documents of one source that were embedded by this model. */
export async function storedHashes(db: Db, source: string, model: string): Promise<Map<string, string>> {
  const { rows } = await db.query<{ path: string; sha256: string }>(
    "SELECT path, sha256 FROM documents WHERE source = $1 AND model = $2",
    [source, model],
  );
  return new Map(rows.map((r) => [r.path, r.sha256]));
}

export interface StoredChunk {
  heading: string;
  content: string;
  embedding: number[];
}

/** Replaces one document and all its chunks in a single transaction. */
export async function replaceDocument(
  db: Db,
  doc: { source: string; path: string; title: string; sha256: string; model: string },
  chunks: StoredChunk[],
): Promise<void> {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO documents (source, path, title, sha256, model)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (source, path)
       DO UPDATE SET title = EXCLUDED.title, sha256 = EXCLUDED.sha256,
                     model = EXCLUDED.model, updated_at = now()
       RETURNING id`,
      [doc.source, doc.path, doc.title, doc.sha256, doc.model],
    );
    const documentId = rows[0]!.id;
    await client.query("DELETE FROM chunks WHERE document_id = $1", [documentId]);

    // Insert in batches of rows to keep each statement's parameter count well under Postgres' limit.
    const BATCH = 200;
    for (let start = 0; start < chunks.length; start += BATCH) {
      const batch = chunks.slice(start, start + BATCH);
      const values: unknown[] = [];
      const tuples = batch.map((c, i) => {
        const o = values.length;
        values.push(documentId, start + i, c.heading, c.content, pgvector.toSql(c.embedding));
        return `($${o + 1}, $${o + 2}, $${o + 3}, $${o + 4}, $${o + 5})`;
      });
      await client.query(
        `INSERT INTO chunks (document_id, idx, heading, content, embedding) VALUES ${tuples.join(", ")}`,
        values,
      );
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

/** Deletes documents of a source whose files no longer exist. Returns how many were removed. */
export async function deleteMissing(db: Db, source: string, keep: string[]): Promise<number> {
  const { rowCount } = await db.query(
    "DELETE FROM documents WHERE source = $1 AND NOT (path = ANY($2::text[]))",
    [source, keep],
  );
  return rowCount ?? 0;
}

export interface SearchHit {
  source: string;
  path: string;
  title: string;
  heading: string;
  content: string;
  /** Cosine similarity, 1 = identical direction. */
  score: number;
}

export async function searchChunks(db: Db, queryEmbedding: number[], limit = 5): Promise<SearchHit[]> {
  const { rows } = await db.query<SearchHit>(
    `SELECT d.source, d.path, d.title, c.heading, c.content,
            1 - (c.embedding <=> $1) AS score
       FROM chunks c JOIN documents d ON d.id = c.document_id
      ORDER BY c.embedding <=> $1
      LIMIT $2`,
    [pgvector.toSql(queryEmbedding), limit],
  );
  return rows.map((r) => ({ ...r, score: Number(r.score) }));
}

export type PageChunk = Omit<SearchHit, "score">;

/** Every chunk of one document, in reading order. */
export async function pageChunks(db: Db, source: string, path: string): Promise<PageChunk[]> {
  const { rows } = await db.query<PageChunk>(
    `SELECT d.source, d.path, d.title, c.heading, c.content
       FROM chunks c JOIN documents d ON d.id = c.document_id
      WHERE d.source = $1 AND d.path = $2
      ORDER BY c.idx`,
    [source, path],
  );
  return rows;
}

export async function counts(db: Db): Promise<{ documents: number; chunks: number }> {
  const { rows } = await db.query<{ documents: string; chunks: string }>(
    "SELECT (SELECT count(*) FROM documents) AS documents, (SELECT count(*) FROM chunks) AS chunks",
  );
  return { documents: Number(rows[0]!.documents), chunks: Number(rows[0]!.chunks) };
}
