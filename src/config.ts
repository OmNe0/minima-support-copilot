import { existsSync } from "node:fs";

export interface Source {
  name: string;
  root: string;
}

export interface Config {
  databaseUrl: string;
  sources: Source[];
  modelCacheDir: string;
  port: number;
}

/** Parses "name=/path,name2=/path2" into sources. Exported for tests. */
export function parseSources(raw: string): Source[] {
  return raw
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const eq = part.indexOf("=");
      if (eq <= 0 || eq === part.length - 1) {
        throw new Error(`SOURCES entry "${part}" must look like name=/absolute/path`);
      }
      return { name: part.slice(0, eq).trim(), root: part.slice(eq + 1).trim() };
    });
}

export function loadConfig(): Config {
  if (existsSync(".env")) process.loadEnvFile(".env");

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL is not set (copy .env.example to .env)");

  const sources = parseSources(process.env.SOURCES ?? "");
  if (sources.length === 0) throw new Error("SOURCES is empty (copy .env.example to .env)");
  for (const s of sources) {
    if (!existsSync(s.root)) throw new Error(`Source "${s.name}" folder does not exist: ${s.root}`);
  }

  const port = Number(process.env.PORT ?? 8787);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT must be 1-65535");

  return {
    databaseUrl,
    sources,
    modelCacheDir: process.env.MODEL_CACHE_DIR ?? ".cache/models",
    port,
  };
}
