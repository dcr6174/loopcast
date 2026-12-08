import { chunkBackend } from './db';
import { assembleChunks, ChunkWriter } from './lib/chunkstore';

type GeneratedTrack = MediaStreamTrack & { writable: WritableStream<VideoFrame> };
type Generator = new (init: { kind: 'video' }) => GeneratedTrack;

export class RecordingOutput {
  readonly canvas = document.createElement('canvas');
  readonly ctx = this.canvas.getContext('2d', { alpha: false })!;
  readonly writer: ChunkWriter;
  readonly recorder: MediaRecorder;
  private readonly videoTrack: MediaStreamTrack;
  private frameWriter?: WritableStreamDefaultWriter<VideoFrame>;
  private lastStamp = -1;
  private closed = false;

  constructor(id: string, w: number, h: number, fps: number, audio: MediaStreamTrack | undefined, options: MediaRecorderOptions, private readonly onError: (e: unknown, quota: boolean) => void) {
    this.canvas.width = w;
    this.canvas.height = h;
    const Generator = (window as Window & { MediaStreamTrackGenerator?: Generator }).MediaStreamTrackGenerator;
    let track: GeneratedTrack | undefined;
    if (Generator && typeof VideoFrame === 'function') {
      try { track = new Generator({ kind: 'video' }); } catch { /* Use the canvas track on other browsers. */ }
    }
    this.videoTrack = track ?? this.canvas.captureStream(fps).getVideoTracks()[0];
    this.frameWriter = track?.writable.getWriter();
    const stream = new MediaStream([this.videoTrack]);
    if (audio) stream.addTrack(audio);
    this.writer = new ChunkWriter(chunkBackend, id, 0, onError);
    try {
      this.recorder = new MediaRecorder(stream, options);
    } catch (err) {
      this.close();
      throw err;
    }
    this.recorder.ondataavailable = (event) => this.writer.append(event.data);
    this.recorder.onerror = (event) => onError(event, false);
  }

  frameReady(timestamp: number): void {
    if (!this.frameWriter) {
      (this.videoTrack as CanvasCaptureMediaStreamTrack).requestFrame?.();
      return;
    }
    if ((this.frameWriter.desiredSize ?? 0) <= 0 || timestamp <= this.lastStamp) return;
    this.lastStamp = timestamp;
    const frame = new VideoFrame(this.canvas, { timestamp });
    void this.frameWriter.write(frame).catch(err => { if (!this.closed) this.onError(err, false); }).finally(() => frame.close());
  }

  async stop(): Promise<void> {
    if (this.recorder.state !== 'inactive') {
      const stopped = new Promise<void>((resolve) => this.recorder.addEventListener('stop', () => resolve(), { once: true }));
      this.recorder.stop();
      await stopped;
    }
    await this.writer.flush();
  }

  async assemble(): Promise<Blob | undefined> {
    const chunks = assembleChunks(await chunkBackend.getChunks(this.writer.recordingId));
    return chunks.used ? new Blob(chunks.blobs, { type: this.recorder.mimeType }) : undefined;
  }

  close(): void {
    this.closed = true;
    void this.frameWriter?.close().catch(() => undefined);
    this.videoTrack.stop();
  }
}
