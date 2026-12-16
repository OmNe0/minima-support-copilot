import { env, pipeline } from "@huggingface/transformers";

export interface Embedder {
  readonly model: string;
  readonly dims: number;
  embedDocuments(texts: string[]): Promise<number[][]>;
  embedQuery(text: string): Promise<number[]>;
}

/**
 * Runs multilingual-e5-small locally (ONNX, CPU): no API key, no account, and no document text
 * leaves the machine. It places the same meaning close together across about 100 languages, so a
 * French question finds an English page. The model (~470 MB) downloads once into cacheDir.
 */
export class LocalEmbedder implements Embedder {
  readonly model = "Xenova/multilingual-e5-small";
  readonly dims = 384;
  // e5 models are trained with these labels in front of every text and search badly without them.
  private static readonly QUERY_PREFIX = "query: ";
  private static readonly DOCUMENT_PREFIX = "passage: ";

  private extractor?: ReturnType<typeof this.load>;

  constructor(private readonly cacheDir: string) {}

  private load() {
    env.cacheDir = this.cacheDir;
    return pipeline("feature-extraction", this.model, { dtype: "fp32" });
  }

  private async run(texts: string[]): Promise<number[][]> {
    this.extractor ??= this.load();
    const extract = await this.extractor;
    const output = await extract(texts, { pooling: "mean", normalize: true });
    const vectors = output.tolist() as number[][];
    for (const v of vectors) {
      if (v.length !== this.dims) throw new Error(`Expected ${this.dims} dimensions, got ${v.length}`);
    }
    return vectors;
  }

  embedDocuments(texts: string[]): Promise<number[][]> {
    return this.run(texts.map((text) => LocalEmbedder.DOCUMENT_PREFIX + text));
  }

  async embedQuery(text: string): Promise<number[]> {
    const [vector] = await this.run([LocalEmbedder.QUERY_PREFIX + text]);
    return vector!;
  }
}
