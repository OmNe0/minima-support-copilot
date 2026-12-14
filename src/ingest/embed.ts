import { env, pipeline } from "@huggingface/transformers";

export interface Embedder {
  readonly model: string;
  readonly dims: number;
  embedDocuments(texts: string[]): Promise<number[][]>;
  embedQuery(text: string): Promise<number[]>;
}

/**
 * Runs bge-small-en-v1.5 locally (ONNX, CPU): no API key, no account, and no document text
 * leaves the machine. The model files (~130 MB) download once into cacheDir.
 */
export class LocalEmbedder implements Embedder {
  readonly model = "Xenova/bge-small-en-v1.5";
  readonly dims = 384;
  // bge models expect this instruction in front of queries, but not in front of documents.
  private static readonly QUERY_PREFIX = "Represent this sentence for searching relevant passages: ";

  private extractor?: ReturnType<typeof this.load>;

  constructor(private readonly cacheDir: string) {}

  private load() {
    env.cacheDir = this.cacheDir;
    return pipeline("feature-extraction", this.model, { dtype: "fp32" });
  }

  private async run(texts: string[]): Promise<number[][]> {
    this.extractor ??= this.load();
    const extract = await this.extractor;
    const output = await extract(texts, { pooling: "cls", normalize: true });
    const vectors = output.tolist() as number[][];
    for (const v of vectors) {
      if (v.length !== this.dims) throw new Error(`Expected ${this.dims} dimensions, got ${v.length}`);
    }
    return vectors;
  }

  embedDocuments(texts: string[]): Promise<number[][]> {
    return this.run(texts);
  }

  async embedQuery(text: string): Promise<number[]> {
    const [vector] = await this.run([LocalEmbedder.QUERY_PREFIX + text]);
    return vector!;
  }
}
