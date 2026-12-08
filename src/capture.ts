// The recording engine: screen + optional camera bubble drawn on a canvas, audio mixed with Web Audio,
// recorded in 1-second chunks that are written to IndexedDB as they arrive.
import { chunkBackend, deleteRecording, finalizeRecording, newId, putMeta, updateMeta, type Meta } from './db';
import { assembleChunks, ChunkWriter } from './lib/chunkstore';
import { bubbleRect, coverCrop, fitRect, outputSize, qualityById, type BubbleConfig, type QualityId } from './lib/layout';
import { pickMime, type MimeChoice } from './lib/mime';
import { defaultTitle } from './lib/format';
import { frameToJpeg } from './media';

export interface CaptureOptions {
  systemAudio: boolean;
  quality: QualityId;
  fps60: boolean;
  micStream?: MediaStream;
  camStream?: MediaStream;
  bubble: BubbleConfig;
}

export type EndReason = 'user' | 'sharing-ended' | 'storage-full' | 'error';

export interface CaptureEvents {
  onTick?(elapsed: number): void;
  /** Fired once when recording ended by itself (browser Stop sharing, storage full, error). */
  onAutoStop?(reason: EndReason, message?: string): void;
}

export class CaptureError extends Error {
  constructor(
    message: string,
    readonly code: 'denied' | 'unsupported' | 'storage' | 'other',
  ) {
    super(message);
  }
}

export function supportsRecording(): boolean {
  return !!(typeof navigator.mediaDevices?.getDisplayMedia === 'function' && typeof MediaRecorder !== 'undefined' && window.isSecureContext);
}

export function chooseMime(): MimeChoice | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined;
  return pickMime((m) => MediaRecorder.isTypeSupported(m));
}

/** Open the browser picker synchronously from the setup button's click. */
export async function requestDisplay(options: Pick<CaptureOptions, 'systemAudio' | 'quality' | 'fps60'>): Promise<MediaStream> {
  if (!supportsRecording() || !chooseMime()) {
    throw new CaptureError('Screen recording requires a supported desktop browser and a secure page (HTTPS or localhost).', 'unsupported');
  }
  try {
    return await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: options.fps60 ? 60 : qualityById(options.quality).fps } },
      audio: options.systemAudio ? { echoCancellation: false, noiseSuppression: false, autoGainControl: false } : false,
    });
  } catch (err) {
    const name = (err as DOMException)?.name;
    if (name === 'NotAllowedError' || name === 'AbortError' || name === 'SecurityError') {
      throw new CaptureError('Screen sharing was cancelled or blocked. Choose a screen to try again, or close setup.', 'denied');
    }
    if (name === 'NotReadableError') {
      throw new CaptureError('Your computer could not share this screen. Check screen-recording access in your system settings and try again.', 'other');
    }
    throw new CaptureError('The screen picker could not open. Return to this tab and choose a screen again.', 'other');
  }
}

export class CaptureSession {
  state: 'new' | 'ready' | 'recording' | 'paused' | 'stopped' = 'new';
  readonly id = newId();
  notices: string[] = [];
  hasSystemAudio = false;

  private output?: MediaStream;
  private screenVideo = document.createElement('video');
  private camVideo?: HTMLVideoElement;
  private canvas = document.createElement('canvas');
  private ctx = this.canvas.getContext('2d', { alpha: false })!;
  private audioCtx?: AudioContext;
  private recorder?: MediaRecorder;
  private writer?: ChunkWriter;
  private ticker?: Worker;
  private fallbackTimer?: number;
  private mime?: MimeChoice;
  private startedAt = 0;
  private segmentStart = 0;
  private accumulated = 0;
  private lastTickUi = 0;
  private thumb?: Blob;
  private thumbTaken = false;
  private stopping?: Promise<Meta | undefined>;
  private hasAudio = false;
  private errored?: { reason: EndReason; message?: string };

  constructor(
    private readonly display: MediaStream,
    private readonly opts: CaptureOptions,
    private readonly events: CaptureEvents = {},
  ) {}

  get elapsed(): number {
    if (this.state === 'recording') return this.accumulated + (performance.now() - this.segmentStart) / 1000;
    return this.accumulated;
  }

  get mimeLabel(): string {
    return this.mime?.label ?? '';
  }

  /** Build the recording pipeline for the screen chosen in setup. */
  async prepare(): Promise<void> {
    const mime = chooseMime();
    if (!mime) throw new CaptureError('This browser cannot record video.', 'unsupported');
    this.mime = mime;
    const q = qualityById(this.opts.quality);
    const fps = this.opts.fps60 ? 60 : q.fps;
    const vt = this.display.getVideoTracks()[0];
    this.checkDisplay();
    vt.addEventListener('ended', () => this.autoStop('sharing-ended'), { once: true });

    this.screenVideo.muted = true;
    this.screenVideo.playsInline = true;
    this.screenVideo.srcObject = new MediaStream([vt]);
    void this.screenVideo.play().catch(() => undefined);
    await new Promise<void>((resolve) => {
      if (this.screenVideo.videoWidth) return resolve();
      this.screenVideo.addEventListener('loadedmetadata', () => resolve(), { once: true });
      setTimeout(resolve, 1500);
    });

    const s = vt.getSettings();
    const src = { w: this.screenVideo.videoWidth || s.width || 1920, h: this.screenVideo.videoHeight || s.height || 1080 };
    const out = outputSize(src, q);
    this.canvas.width = out.w;
    this.canvas.height = out.h;
    this.checkDisplay();

    if (this.opts.camStream) {
      this.camVideo = document.createElement('video');
      this.camVideo.muted = true;
      this.camVideo.playsInline = true;
      this.camVideo.srcObject = this.opts.camStream;
      void this.camVideo.play().catch(() => undefined);
    }

    // Audio: system/tab audio and microphone are mixed into one track.
    const sysTracks = this.display.getAudioTracks();
    const micTracks = this.opts.micStream?.getAudioTracks() ?? [];
    this.hasSystemAudio = sysTracks.length > 0;
    if (this.opts.systemAudio && !this.hasSystemAudio) {
      this.notices.push('No system audio was shared. To include it next time, enable audio in the share picker.');
    }
    this.drawFrame();
    this.output = this.canvas.captureStream(fps);
    this.hasAudio = this.hasSystemAudio || micTracks.length > 0;
    if (this.hasAudio) {
      this.audioCtx = new AudioContext();
      void this.audioCtx.resume().catch(() => undefined);
      const dest = this.audioCtx.createMediaStreamDestination();
      for (const tracks of [sysTracks, micTracks]) {
        if (tracks.length) this.audioCtx.createMediaStreamSource(new MediaStream(tracks)).connect(dest);
      }
      this.output.addTrack(dest.stream.getAudioTracks()[0]);
    }
    const pixelsPerSec = out.w * out.h * fps;
    const videoBps = Math.round(Math.min(16_000_000, Math.max(1_200_000, pixelsPerSec * 0.07)));
    this.recorder = new MediaRecorder(this.output, { mimeType: mime.mime, videoBitsPerSecond: videoBps, audioBitsPerSecond: 128_000 });
    this.startTicker(fps);
    this.state = 'ready';
  }

  private checkDisplay(): void {
    if (this.display.getVideoTracks()[0]?.readyState !== 'live' || this.errored) {
      throw new CaptureError('Screen sharing ended before recording started. Choose a screen again to record.', 'other');
    }
  }

  private startTicker(fps: number): void {
    const interval = Math.round(1000 / fps);
    try {
      this.ticker = new Worker(new URL('./ticker.worker.ts', import.meta.url), { type: 'module' });
      this.ticker.onmessage = () => this.drawFrame();
      this.ticker.postMessage({ start: interval });
    } catch {
      this.fallbackTimer = window.setInterval(() => this.drawFrame(), interval);
    }
  }

  /** Draws one composited frame: screen, then the camera bubble. */
  private drawFrame(): void {
    if (this.state === 'paused' || this.state === 'stopped') return;
    const { ctx, canvas } = this;
    const cw = { w: canvas.width, h: canvas.height };
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, cw.w, cw.h);
    const sv = this.screenVideo;
    if (sv.readyState >= 2 && sv.videoWidth) {
      const r = fitRect({ w: sv.videoWidth, h: sv.videoHeight }, cw);
      ctx.drawImage(sv, r.x, r.y, r.w, r.h);
    }
    const cam = this.camVideo;
    if (cam && cam.readyState >= 2 && cam.videoWidth) {
      const b = bubbleRect(this.opts.bubble, cw);
      const crop = coverCrop({ w: cam.videoWidth, h: cam.videoHeight }, { w: b.w, h: b.h });
      ctx.save();
      ctx.beginPath();
      const radius = this.opts.bubble.shape === 'circle' ? b.h / 2 : b.h * 0.18;
      ctx.roundRect(b.x, b.y, b.w, b.h, radius);
      ctx.clip();
      if (this.opts.bubble.mirror) {
        ctx.translate(b.x + b.w, b.y);
        ctx.scale(-1, 1);
        ctx.drawImage(cam, crop.x, crop.y, crop.w, crop.h, 0, 0, b.w, b.h);
      } else {
        ctx.drawImage(cam, crop.x, crop.y, crop.w, crop.h, b.x, b.y, b.w, b.h);
      }
      ctx.restore();
      ctx.save();
      ctx.lineWidth = Math.max(3, b.h * 0.025);
      ctx.strokeStyle = 'rgba(255,255,255,0.95)';
      ctx.beginPath();
      ctx.roundRect(b.x, b.y, b.w, b.h, radius);
      ctx.stroke();
      ctx.restore();
    }
    if (this.state === 'recording') {
      const now = performance.now();
      if (now - this.lastTickUi > 200) {
        this.lastTickUi = now;
        this.events.onTick?.(this.elapsed);
      }
      if (!this.thumbTaken && this.elapsed > 1) {
        this.thumbTaken = true;
        void frameToJpeg(canvas, 480).then((b) => {
          this.thumb = b;
          if (b) void updateMeta(this.id, { thumb: b }).catch(() => undefined);
        });
      }
    }
  }

  /** Called after the countdown. Creates the library entry and starts the recorder. */
  async start(): Promise<void> {
    this.checkDisplay();
    if (this.state !== 'ready' || !this.recorder || !this.mime) throw new CaptureError('Recording setup did not finish. Please try again.', 'other');
    const now = Date.now();
    this.startedAt = now;
    const meta: Meta = {
      id: this.id,
      title: defaultTitle(now),
      createdAt: now,
      updatedAt: now,
      status: 'recording',
      mime: this.mime.mime,
      duration: 0,
      size: 0,
      hasAudio: this.hasAudio,
      hasCamera: !!this.camVideo,
      width: this.canvas.width,
      height: this.canvas.height,
      chunks: 0,
    };
    try {
      await putMeta(meta);
    } catch (err) {
      throw new CaptureError('Loopcast could not save to this browser. Free up some disk space or leave private browsing, then try again.', 'storage');
    }
    this.checkDisplay();
    this.writer = new ChunkWriter(chunkBackend, this.id, 0, (_err, quota) => {
      void this.autoStop(quota ? 'storage-full' : 'error', quota ? 'Your device is out of storage space.' : 'Saving the recording failed.');
    });
    this.recorder.ondataavailable = (e) => {
      this.writer?.append(e.data);
      const w = this.writer;
      if (w && !w.error) {
        void updateMeta(this.id, { duration: Math.round(this.elapsed * 10) / 10, size: w.bytes, chunks: w.count }).catch(() => undefined);
      }
    };
    this.recorder.onerror = () => void this.autoStop('error', 'The recorder stopped unexpectedly.');
    this.recorder.start(1000);
    this.segmentStart = performance.now();
    this.state = 'recording';
  }

  pause(): void {
    if (this.state !== 'recording') return;
    this.accumulated = this.elapsed;
    this.recorder?.pause();
    this.state = 'paused';
  }

  resume(): void {
    if (this.state !== 'paused') return;
    this.recorder?.resume();
    this.segmentStart = performance.now();
    this.state = 'recording';
  }

  private autoStop(reason: EndReason, message?: string): void {
    if (this.state === 'stopped' || this.stopping || this.errored) return;
    this.errored = { reason, message };
    this.events.onAutoStop?.(reason, message);
  }

  get autoStopReason(): { reason: EndReason; message?: string } | undefined {
    return this.errored;
  }

  /** Stops, assembles the chunks into one file and stores it. */
  stop(): Promise<Meta | undefined> {
    if (this.stopping) return this.stopping;
    this.stopping = this.doStop();
    return this.stopping;
  }

  private async doStop(): Promise<Meta | undefined> {
    const wasRecording = this.state === 'recording' || this.state === 'paused';
    const duration = this.elapsed;
    this.accumulated = duration;
    this.state = 'stopped';
    try {
      if (this.recorder && this.recorder.state !== 'inactive') {
        const stopped = new Promise<void>((r) => this.recorder!.addEventListener('stop', () => r(), { once: true }));
        this.recorder.stop();
        await stopped;
      }
      if (!wasRecording || !this.writer) return undefined;
      await this.writer.flush();
      const rows = await chunkBackend.getChunks(this.id);
      const asm = assembleChunks(rows);
      if (asm.used === 0) {
        throw new CaptureError('Nothing was recorded. Try again, and keep the recording running for at least a second.', 'other');
      }
      const blob = new Blob(asm.blobs, { type: this.mime!.mime });
      const meta = await finalizeRecording(this.id, blob, {
        duration: Math.round(duration * 10) / 10,
        thumb: this.thumb,
        chunks: asm.used,
      });
      return meta;
    } finally {
      this.dispose();
    }
  }

  /** Stops everything and removes the unfinished recording. */
  async cancel(): Promise<void> {
    this.state = 'stopped';
    this.dispose();
    if (this.startedAt) {
      await deleteRecording(this.id).catch(() => undefined);
    }
  }

  private disposeAudio(): void {
    void this.audioCtx?.close().catch(() => undefined);
    this.audioCtx = undefined;
  }

  private dispose(): void {
    this.ticker?.postMessage({ start: 0 });
    this.ticker?.terminate();
    this.ticker = undefined;
    if (this.fallbackTimer) clearInterval(this.fallbackTimer);
    for (const s of [this.display, this.opts.micStream, this.opts.camStream, this.output]) s?.getTracks().forEach((t) => t.stop());
    this.screenVideo.srcObject = null;
    if (this.camVideo) this.camVideo.srcObject = null;
    this.disposeAudio();
  }
}
