// Decode locally, then send audio to the worker for the selected recognizer.
import { decodeToMono16k } from './audio16k';
import { koyalModel, type CaptionQuality, type CaptionLanguage, type WorkerResponse } from './models';
import type { Segment } from './lib/subtitles';

export interface TranscribeCallbacks {
  onStatus(message: string): void;
  onDownload(loaded: number, total: number): void;
  onProgress(done: number, total: number, segments: Segment[]): void;
}

export interface TranscribeJob {
  promise: Promise<{ segments: Segment[]; device: string }>;
  cancel(): void;
}

export function startTranscription(blob: Blob, quality: CaptionQuality, language: CaptionLanguage, cb: TranscribeCallbacks): TranscribeJob {
  let worker: Worker | undefined;
  let cancelled = false;
  let rejectJob: (e: Error) => void = () => undefined;
  const promise = new Promise<{ segments: Segment[]; device: string }>((resolve, reject) => {
    rejectJob = reject;
    void (async () => {
      try {
        cb.onStatus('Preparing the audio…');
        const audio = await decodeToMono16k(await blob.arrayBuffer());
        if (cancelled) return;
        if (audio.length < 1600 || audio.every((v) => Math.abs(v) < 1e-5)) {
          reject(new Error('There is no sound in this recording, so there is nothing to transcribe.'));
          return;
        }
        worker = koyalModel(language)
          ? new Worker(new URL('./koyal.worker.ts', import.meta.url), { type: 'module' })
          : new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
        let device = 'wasm';
        worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
          const m = e.data;
          if (m.type === 'status') cb.onStatus(m.message);
          else if (m.type === 'download') cb.onDownload(m.loaded, m.total);
          else if (m.type === 'ready') {
            device = m.device;
            cb.onStatus('Listening…');
          } else if (m.type === 'chunk') cb.onProgress(m.done, m.total, m.segments);
          else if (m.type === 'done') {
            worker?.terminate();
            resolve({ segments: m.segments, device });
          } else if (m.type === 'error') {
            worker?.terminate();
            reject(new Error(m.message));
          }
        };
        worker.onerror = (e) => {
          worker?.terminate();
          reject(new Error(`The transcription worker stopped: ${e.message || 'unknown error'}.`));
        };
        const copy = new Float32Array(audio);
        worker.postMessage({ type: 'transcribe', quality, language, audio: copy }, [copy.buffer]);
      } catch (err) {
        reject(err as Error);
      }
    })();
  });
  return {
    promise,
    cancel: () => {
      cancelled = true;
      worker?.terminate();
      rejectJob(new DOMException('Cancelled', 'AbortError'));
    },
  };
}
