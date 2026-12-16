export interface Chunk {
  /** Heading path inside the document, e.g. "Install > Linux". Empty before the first heading. */
  heading: string;
  /** The chunk's own text, as shown to the reader as a source. */
  content: string;
}

export interface ChunkedDocument {
  title: string;
  chunks: Chunk[];
}

export interface ChunkOptions {
  /** Target upper size of a chunk, in characters. */
  maxChars?: number;
  /** Chunks with fewer word characters than this are dropped (empty sections, lone links). */
  minWordChars?: number;
}

const HEADING = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const FENCE = /^\s*(```|~~~)/;

/** Splits off YAML front matter, keeping its `title`: docs sites put the page title there. */
function splitFrontMatter(text: string): { title: string; body: string } {
  if (!text.startsWith("---\n")) return { title: "", body: text };
  const end = text.indexOf("\n---", 3);
  if (end === -1) return { title: "", body: text };
  const after = text.indexOf("\n", end + 4);
  const raw = /^title:[ \t]*(.+?)[ \t]*$/m.exec(text.slice(4, end))?.[1] ?? "";
  return {
    title: raw.replace(/^(["'])(.*)\1$/, "$2").trim(),
    body: after === -1 ? "" : text.slice(after + 1),
  };
}

function cleanHeading(raw: string): string {
  // Drop markdown links and emphasis so "[Install](x) **now**" reads "Install now".
  return raw
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_`]/g, "")
    .trim();
}

function wordChars(text: string): number {
  return (text.match(/[\p{L}\p{N}]/gu) ?? []).length;
}

/** Splits text that is longer than maxChars, preferring paragraph, then line, then word breaks. */
function splitLong(text: string, maxChars: number): string[] {
  if (text.length <= maxChars) return [text];

  const pieces: string[] = [];
  let current = "";
  const flush = () => {
    if (current.trim()) pieces.push(current.trim());
    current = "";
  };

  for (const para of text.split(/\n\s*\n/)) {
    const candidate = current ? `${current}\n\n${para}` : para;
    if (candidate.length <= maxChars) {
      current = candidate;
      continue;
    }
    flush();
    if (para.length <= maxChars) {
      current = para;
      continue;
    }
    // One paragraph (often a code block or a table) larger than maxChars: cut at line ends,
    // then at spaces, never mid-word unless a single word is itself too long.
    let rest = para;
    while (rest.length > maxChars) {
      let cut = rest.lastIndexOf("\n", maxChars);
      if (cut < maxChars / 2) cut = rest.lastIndexOf(" ", maxChars);
      if (cut < maxChars / 2) cut = maxChars;
      pieces.push(rest.slice(0, cut).trim());
      rest = rest.slice(cut).trimStart();
    }
    current = rest;
  }
  flush();
  return pieces;
}

/**
 * Splits a markdown document into chunks along its headings, so each chunk is about one thing
 * and carries the heading path that says what that thing is.
 */
export function chunkMarkdown(
  markdown: string,
  fallbackTitle: string,
  options: ChunkOptions = {},
): ChunkedDocument {
  const maxChars = options.maxChars ?? 1500;
  const minWordChars = options.minWordChars ?? 40;

  const { title: pageTitle, body } = splitFrontMatter(markdown.replace(/\r\n?/g, "\n"));
  const lines = body.split("\n");

  let title = pageTitle;
  const stack: { level: number; text: string }[] = [];
  const sections: { heading: string; lines: string[] }[] = [{ heading: "", lines: [] }];
  let inFence = false;

  for (const line of lines) {
    if (FENCE.test(line)) inFence = !inFence;
    const match = inFence ? null : HEADING.exec(line);
    if (match) {
      const level = match[1]!.length;
      const text = cleanHeading(match[2]!);
      if (!title && level === 1 && text) title = text;
      while (stack.length && stack[stack.length - 1]!.level >= level) stack.pop();
      if (text) stack.push({ level, text });
      // The document title is already stored on the document; leave it out of every path.
      const path = stack.filter((h) => !(h.level === 1 && h.text === title)).map((h) => h.text);
      sections.push({ heading: path.join(" > "), lines: [] });
      continue;
    }
    sections[sections.length - 1]!.lines.push(line);
  }

  const chunks: Chunk[] = [];
  for (const section of sections) {
    const text = section.lines.join("\n").trim();
    if (!text) continue;
    for (const piece of splitLong(text, maxChars)) {
      if (wordChars(piece) >= minWordChars) chunks.push({ heading: section.heading, content: piece });
    }
  }

  return { title: title || fallbackTitle, chunks };
}

/**
 * The text that gets embedded: title and heading first, so a chunk that only says
 * "Run the command below" is still found by a question about the topic its heading names.
 */
export function embeddingText(title: string, chunk: Chunk): string {
  const head = chunk.heading ? `${title} > ${chunk.heading}` : title;
  return `${head}\n\n${chunk.content}`;
}
