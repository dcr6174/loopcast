/**
 * Chunked recording storage logic. The actual persistence (IndexedDB) is behind `ChunkBackend`,
 * so this file stays DOM-free and testable.
 */

export interface StoredChunk {
  idx: number;
  blob: Blob;
}

export interface ChunkBackend {
  putChunk(recordingId: string, idx: number, blob: Blob): Promise<void>;
  getChunks(recordingId: string): Promise<StoredChunk[]>;
  deleteChunks(recordingId: string): Promise<void>;
}

/** True for the errors browsers throw when the disk quota is exhausted. */
export function isQuotaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; code?: number; message?: string };
  return e.name === 'QuotaExceededError' || e.code === 22 || /quota/i.test(e.message ?? '');
}

/**
 * Writes chunks one after the other (in order) as they arrive. Memory stays flat because each
 * blob is handed to the backend and then forgotten.
 */
export class ChunkWriter {
  private chain: Promise<void> = Promise.resolve();
  private next: number;
  bytes = 0;
  count = 0;
  /** Set when a write failed; later appends are ignored. */
  error: unknown;

  constructor(
    private readonly backend: ChunkBackend,
    readonly recordingId: string,
    startIdx = 0,
    private readonly onError?: (err: unknown, quota: boolean) => void,
  ) {
    this.next = startIdx;
  }

  append(blob: Blob): void {
    if (this.error || blob.size === 0) return;
    const idx = this.next++;
    this.bytes += blob.size;
    this.count++;
    this.chain = this.chain
      .then(() => (this.error ? undefined : this.backend.putChunk(this.recordingId, idx, blob)))
      .catch((err) => {
        this.error = err;
        this.onError?.(err, isQuotaError(err));
      });
  }

  /** Resolves when every queued chunk has been written. */
  flush(): Promise<void> {
    return this.chain;
  }
}

export interface Assembled {
  blobs: Blob[];
  bytes: number;
  /** Number of chunks used (stops at the first gap). */
  used: number;
  /** True when chunks after a gap were dropped. */
  hadGap: boolean;
}

/** Sorts chunks by index and keeps the contiguous run from 0; a gap means later data is unusable. */
export function assembleChunks(rows: StoredChunk[]): Assembled {
  const sorted = [...rows].sort((a, b) => a.idx - b.idx);
  const blobs: Blob[] = [];
  let bytes = 0;
  let expected = 0;
  let hadGap = false;
  for (const r of sorted) {
    if (r.idx < expected) continue; // duplicate index
    if (r.idx > expected) {
      hadGap = true;
      break;
    }
    blobs.push(r.blob);
    bytes += r.blob.size;
    expected++;
  }
  return { blobs, bytes, used: blobs.length, hadGap };
}

export interface RecoveryInput {
  /** Last duration (seconds) saved with a chunk write, from the recording's meta record. */
  savedDuration: number;
  /** Chunk count and wall clock hints. */
  chunks: number;
  startedAt: number;
  updatedAt: number;
  chunkSeconds: number;
}

/** Best guess for the length of an interrupted recording. */
export function estimateRecoveredDuration(i: RecoveryInput): number {
  const fromChunks = i.chunks * i.chunkSeconds;
  const fromClock = Math.max(0, (i.updatedAt - i.startedAt) / 1000);
  const best = i.savedDuration > 0 ? i.savedDuration : Math.min(fromChunks || fromClock, fromClock || fromChunks);
  return Math.max(0, Math.round(best * 10) / 10);
}
