type AuditionSettings = {
  provider: string;
  protocol: string;
  model: string;
  voice: string;
  language: string;
  experimental: boolean;
};

export function auditionKey(settings: AuditionSettings, sentence: string): string {
  return JSON.stringify([settings.provider, settings.protocol, settings.model, settings.voice, settings.language, settings.experimental, sentence]);
}

export type AuditionResult = { blob: Blob; cached: boolean };

// Session-only LRU cache. Store the audio blobs, not playing object URLs.
export class AuditionCache {
  private entries = new Map<string, Blob>();
  private pending = new Map<string, Promise<Blob>>();
  private bytes = 0;
  private generation = 0;
  private readonly maxBytes: number;
  private readonly maxEntries: number;

  constructor(maxBytes = 64 * 1024 * 1024, maxEntries = 512) {
    this.maxBytes = maxBytes;
    this.maxEntries = maxEntries;
  }

  get(key: string): Blob | undefined {
    const blob = this.entries.get(key);
    if (blob) {
      this.entries.delete(key);
      this.entries.set(key, blob);
    }
    return blob;
  }

  clear(): void {
    this.entries.clear();
    this.pending.clear();
    this.bytes = 0;
    this.generation++;
  }

  private remember(key: string, blob: Blob): void {
    if (blob.size > this.maxBytes || this.maxEntries <= 0) return;
    const previous = this.entries.get(key);
    if (previous) {
      this.entries.delete(key);
      this.bytes -= previous.size;
    }
    this.entries.set(key, blob);
    this.bytes += blob.size;
    while (this.bytes > this.maxBytes || this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.bytes -= this.entries.get(oldest)!.size;
      this.entries.delete(oldest);
    }
  }

  async load(key: string, render: () => Promise<Blob>): Promise<AuditionResult | null> {
    const cached = this.get(key);
    if (cached) return { blob: cached, cached: true };
    const generation = this.generation;
    let pending = this.pending.get(key);
    const joined = !!pending;
    if (!pending) {
      pending = Promise.resolve().then(render);
      this.pending.set(key, pending);
    }
    try {
      const blob = await pending;
      if (generation !== this.generation) return null;
      this.remember(key, blob);
      return { blob, cached: joined };
    } catch (error) {
      // Ignore failures from audio that belongs to a previous sentence.
      if (generation !== this.generation) return null;
      throw error;
    } finally {
      if (this.pending.get(key) === pending) this.pending.delete(key);
    }
  }
}
