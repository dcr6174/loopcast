import { describe, expect, it } from 'vitest';
import {
  assembleChunks,
  ChunkWriter,
  estimateRecoveredDuration,
  isQuotaError,
  type ChunkBackend,
  type StoredChunk,
} from '../src/lib/chunkstore';

class MemoryBackend implements ChunkBackend {
  rows = new Map<string, StoredChunk[]>();
  failAfter = Infinity;
  writes = 0;
  async putChunk(id: string, idx: number, blob: Blob) {
    if (this.writes >= this.failAfter) throw new DOMException('full', 'QuotaExceededError');
    this.writes++;
    const list = this.rows.get(id) ?? [];
    list.push({ idx, blob });
    this.rows.set(id, list);
  }
  async getChunks(id: string) {
    return this.rows.get(id) ?? [];
  }
  async deleteChunks(id: string) {
    this.rows.delete(id);
  }
}

const blob = (n: number) => new Blob([new Uint8Array(n)]);

describe('ChunkWriter', () => {
  it('writes chunks in order and counts bytes', async () => {
    const b = new MemoryBackend();
    const w = new ChunkWriter(b, 'a');
    w.append(blob(10));
    w.append(blob(20));
    w.append(blob(0)); // empty chunks are skipped
    w.append(blob(5));
    await w.flush();
    expect(w.count).toBe(3);
    expect(w.bytes).toBe(35);
    expect((await b.getChunks('a')).map((c) => c.idx)).toEqual([0, 1, 2]);
  });

  it('continues numbering from startIdx', async () => {
    const b = new MemoryBackend();
    const w = new ChunkWriter(b, 'a', 7);
    w.append(blob(1));
    await w.flush();
    expect((await b.getChunks('a'))[0].idx).toBe(7);
  });

  it('reports quota errors once and stops writing', async () => {
    const b = new MemoryBackend();
    b.failAfter = 2;
    const seen: boolean[] = [];
    const w = new ChunkWriter(b, 'a', 0, (_e, quota) => seen.push(quota));
    for (let i = 0; i < 5; i++) w.append(blob(3));
    await w.flush();
    expect(seen).toEqual([true]);
    expect((await b.getChunks('a')).length).toBe(2);
    w.append(blob(3));
    await w.flush();
    expect((await b.getChunks('a')).length).toBe(2);
  });
});

describe('assembleChunks', () => {
  it('sorts and sums', () => {
    const r = assembleChunks([
      { idx: 1, blob: blob(5) },
      { idx: 0, blob: blob(10) },
    ]);
    expect(r.used).toBe(2);
    expect(r.bytes).toBe(15);
    expect(r.hadGap).toBe(false);
  });
  it('stops at a gap', () => {
    const r = assembleChunks([
      { idx: 0, blob: blob(1) },
      { idx: 1, blob: blob(1) },
      { idx: 3, blob: blob(1) },
    ]);
    expect(r.used).toBe(2);
    expect(r.hadGap).toBe(true);
  });
  it('ignores duplicates and handles empty input', () => {
    expect(assembleChunks([{ idx: 0, blob: blob(1) }, { idx: 0, blob: blob(9) }]).used).toBe(1);
    expect(assembleChunks([]).used).toBe(0);
  });
});

describe('recovery', () => {
  it('detects quota errors', () => {
    expect(isQuotaError(new DOMException('x', 'QuotaExceededError'))).toBe(true);
    expect(isQuotaError({ message: 'Quota exceeded' })).toBe(true);
    expect(isQuotaError(new Error('other'))).toBe(false);
    expect(isQuotaError(null)).toBe(false);
  });
  it('prefers the saved duration', () => {
    expect(estimateRecoveredDuration({ savedDuration: 12.34, chunks: 5, startedAt: 0, updatedAt: 20_000, chunkSeconds: 1 })).toBe(12.3);
  });
  it('estimates from chunks and clock otherwise', () => {
    expect(estimateRecoveredDuration({ savedDuration: 0, chunks: 5, startedAt: 0, updatedAt: 7_000, chunkSeconds: 1 })).toBe(5);
    expect(estimateRecoveredDuration({ savedDuration: 0, chunks: 0, startedAt: 0, updatedAt: 0, chunkSeconds: 1 })).toBe(0);
  });
});
