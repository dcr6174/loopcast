// IndexedDB storage. Recordings, their chunks (while recording) and final files live here only.
import type { ChunkBackend, StoredChunk } from './lib/chunkstore';
import type { Segment } from './lib/subtitles';

import type { CaptionLanguage } from './models';

export interface Transcript {
  language?: CaptionLanguage;
  segments: Segment[];
  model: string;
  device: string;
  createdAt: number;
}

export interface Meta {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  /** 'recording' means unfinished (crash or closed tab) and recoverable. */
  status: 'recording' | 'ready';
  mime: string;
  duration: number;
  size: number;
  hasAudio: boolean;
  hasCamera: boolean;
  timingRepaired?: boolean;
  screenBytes?: number;
  width: number;
  height: number;
  chunks: number;
  thumb?: Blob;
  transcript?: Transcript;
  note?: string;
}

const DB_NAME = 'loopcast';
const DB_VERSION = 1;
let dbPromise: Promise<IDBDatabase> | undefined;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore('recordings', { keyPath: 'id' });
      db.createObjectStore('chunks', { keyPath: ['id', 'idx'] });
      db.createObjectStore('blobs', { keyPath: 'id' });
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = undefined;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = undefined;
      reject(req.error);
    };
    req.onblocked = () => reject(new Error('The database is blocked by another Loopcast tab. Close it and try again.'));
  });
  return dbPromise;
}

function wrap<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new DOMException('Aborted', 'AbortError'));
  });
}

export async function isStorageAvailable(): Promise<boolean> {
  try {
    await openDb();
    return true;
  } catch {
    return false;
  }
}

export async function listRecordings(): Promise<Meta[]> {
  const db = await openDb();
  const all = await wrap(db.transaction('recordings').objectStore('recordings').getAll() as IDBRequest<Meta[]>);
  return all.sort((a, b) => b.createdAt - a.createdAt);
}

export async function getMeta(id: string): Promise<Meta | undefined> {
  const db = await openDb();
  return wrap(db.transaction('recordings').objectStore('recordings').get(id) as IDBRequest<Meta | undefined>);
}

export async function putMeta(meta: Meta): Promise<void> {
  const db = await openDb();
  const tx = db.transaction('recordings', 'readwrite');
  tx.objectStore('recordings').put(meta);
  await done(tx);
}

/** Read-modify-write inside one transaction. */
export async function updateMeta(id: string, patch: Partial<Meta>): Promise<Meta | undefined> {
  const db = await openDb();
  const tx = db.transaction('recordings', 'readwrite');
  const store = tx.objectStore('recordings');
  const cur = (await wrap(store.get(id) as IDBRequest<Meta | undefined>)) as Meta | undefined;
  if (!cur) return undefined;
  const next = { ...cur, ...patch, updatedAt: Date.now() };
  store.put(next);
  await done(tx);
  return next;
}

export const screenKey = (id: string) => `screen:${id}`;

function clearRecordingChunks(tx: IDBTransaction, id: string): void {
  for (const key of [id, screenKey(id)]) {
    tx.objectStore('chunks').delete(IDBKeyRange.bound([key, 0], [key, Number.MAX_SAFE_INTEGER]));
  }
}

export async function getBlob(id: string): Promise<Blob | undefined> {
  const db = await openDb();
  const row = await wrap(db.transaction('blobs').objectStore('blobs').get(id) as IDBRequest<{ id: string; blob: Blob } | undefined>);
  return row?.blob;
}

/** Stores the final file and marks the recording ready, then removes its chunks. */
export async function finalizeRecording(id: string, blob: Blob, patch: Partial<Meta>, screen?: Blob): Promise<Meta> {
  const db = await openDb();
  const tx = db.transaction(['recordings', 'blobs', 'chunks'], 'readwrite');
  const metas = tx.objectStore('recordings');
  const cur = (await wrap(metas.get(id) as IDBRequest<Meta | undefined>)) as Meta;
  const next: Meta = { ...cur, ...patch, status: 'ready', size: blob.size, screenBytes: screen?.size, updatedAt: Date.now() };
  tx.objectStore('blobs').put({ id, blob });
  if (screen) tx.objectStore('blobs').put({ id: screenKey(id), blob: screen });
  metas.put(next);
  clearRecordingChunks(tx, id);
  await done(tx);
  return next;
}

export async function deleteRecording(id: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(['recordings', 'blobs', 'chunks'], 'readwrite');
  tx.objectStore('recordings').delete(id);
  tx.objectStore('blobs').delete(id);
  tx.objectStore('blobs').delete(screenKey(id));
  clearRecordingChunks(tx, id);
  await done(tx);
}

export async function deleteEverything(): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(['recordings', 'blobs', 'chunks'], 'readwrite');
  tx.objectStore('recordings').clear();
  tx.objectStore('blobs').clear();
  tx.objectStore('chunks').clear();
  await done(tx);
  db.close();
  dbPromise = undefined;
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
}

/** Chunk storage used while recording. */
export const chunkBackend: ChunkBackend = {
  async putChunk(id, idx, blob) {
    const db = await openDb();
    const tx = db.transaction('chunks', 'readwrite');
    tx.objectStore('chunks').put({ id, idx, blob });
    await done(tx);
  },
  async getChunks(id): Promise<StoredChunk[]> {
    const db = await openDb();
    const rows = await wrap(
      db.transaction('chunks').objectStore('chunks').getAll(IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER])) as IDBRequest<{ idx: number; blob: Blob }[]>,
    );
    return rows.map((r) => ({ idx: r.idx, blob: r.blob }));
  },
  async deleteChunks(id) {
    const db = await openDb();
    const tx = db.transaction('chunks', 'readwrite');
    tx.objectStore('chunks').delete(IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER]));
    await done(tx);
  },
};

export async function storageEstimate(): Promise<{ usage: number; quota: number } | undefined> {
  try {
    const e = await navigator.storage?.estimate?.();
    if (e && typeof e.usage === 'number' && typeof e.quota === 'number') return { usage: e.usage, quota: e.quota };
  } catch {
    /* ignore */
  }
  return undefined;
}

export async function requestPersistence(): Promise<void> {
  try {
    await navigator.storage?.persist?.();
  } catch {
    /* ignore */
  }
}

export function newId(): string {
  return crypto.randomUUID();
}

/** Saves a complete recording (for example a trimmed copy) in one transaction. */
export async function saveNewRecording(meta: Meta, blob: Blob, screen?: Blob): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(['recordings', 'blobs'], 'readwrite');
  tx.objectStore('recordings').put({ ...meta, status: 'ready', size: blob.size, screenBytes: screen?.size });
  tx.objectStore('blobs').put({ id: meta.id, blob });
  if (screen) tx.objectStore('blobs').put({ id: screenKey(meta.id), blob: screen });
  await done(tx);
}
