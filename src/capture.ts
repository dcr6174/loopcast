// The recording engine: screen + optional camera bubble drawn on a canvas, audio mixed with Web Audio,
// recorded in 1-second chunks that are written to IndexedDB as they arrive.
import { screenKey, deleteRecording, finalizeRecording, newId, putMeta, updateMeta, type Meta } from './db';
import { RecordingOutput } from './recordingOutput';
import { VideoSource } from './videoSource';
import { RecordingInk } from './ink';
import { bubbleRect, coverCrop, fitRect, outputSize, qualityById, type BubbleConfig, type QualityId } from './lib/layout';
import { pickMime, type MimeChoice } from './lib/mime';
import { defaultTitle } from './lib/format';
import { frameToJpeg, prepareRecordedAudio } from './media';

export interface CaptureOptions {
  systemAudio: boolean;
  quality: QualityId;
  fps60: boolean;
  syncMs: number;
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
  timingNotice?: string;
  private disposed = false;
  hasSystemAudio = false;

  private primary?: RecordingOutput;
  private clean?: RecordingOutput;
  private readonly screen = new VideoSource();
  private camera?: VideoSource;
  private audioCtx?: AudioContext;
  private mixedAudio?: MediaStreamTrack;
  private ink?: RecordingInk;
  private frameInterval = 0;
  private lastDraw = -Infinity;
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

    const cam = this.opts.camStream?.getVideoTracks()[0];
    if (cam) this.camera = new VideoSource();
    const correction = Math.max(-500, Math.min(500, this.opts.syncMs || 0));
    const videoDelay = Math.max(0, -correction);
    const frame = () => this.drawFrame();
    await Promise.all([this.screen.open(vt, frame, videoDelay), cam && this.camera?.open(cam, frame, videoDelay)]);
    this.checkDisplay();
    const out = outputSize({ w: this.screen.width, h: this.screen.height }, q);
    const sys = this.display.getAudioTracks();
    const mic = this.opts.micStream?.getAudioTracks() ?? [];
    this.hasSystemAudio = sys.length > 0;
    if (this.opts.systemAudio && !sys.length) this.notices.push('No computer sound was shared. Enable audio in the share picker to include it.');
    const sources = [...sys, ...mic].filter(t => t.readyState === 'live');
    let audio = sources[0];
    if (sources.length > 1 || (audio && correction > 0)) {
      this.audioCtx = new AudioContext({ latencyHint: 'interactive' });
      const dest = this.audioCtx.createMediaStreamDestination();
      const delay = this.audioCtx.createDelay(0.5);
      delay.delayTime.value = Math.max(0, correction) / 1000;
      delay.connect(dest);
      for (const track of sources) this.audioCtx.createMediaStreamSource(new MediaStream([track])).connect(delay);
      let timeout: number | undefined;
      try {
        await Promise.race([this.audioCtx.resume(), new Promise<never>((_, reject) => {
          timeout = window.setTimeout(() => reject(new CaptureError('Audio could not start. Return to the studio and try again.', 'other')), 5000);
        })]);
      } finally { clearTimeout(timeout); }
      audio = this.mixedAudio = dest.stream.getAudioTracks()[0];
    }
    this.hasAudio = !!audio;
    this.frameInterval = 1000 / fps;
    const options = { mimeType: mime.mime, videoBitsPerSecond: Math.round(Math.min(16_000_000, Math.max(1_200_000, out.w * out.h * fps * 0.07))), audioBitsPerSecond: 128_000 };
    const failed = (_err: unknown, quota: boolean) => this.autoStop(quota ? 'storage-full' : 'error');
    this.primary = new RecordingOutput(this.id, out.w, out.h, fps, audio, options, failed);
    if (cam) this.clean = new RecordingOutput(screenKey(this.id), out.w, out.h, fps, audio, options, failed);
    this.drawFrame(true);
    // Also refresh on static sources and on browsers that throttle video presentation callbacks.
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
    const refresh = () => {
      // Let arriving capture frames drive the encoder. Only repeat a frame when the inputs are idle.
      if (performance.now() - this.lastDraw > this.frameInterval * 1.5) this.drawFrame();
    };
    try {
      this.ticker = new Worker(new URL('./ticker.worker.ts', import.meta.url), { type: 'module' });
      this.ticker.onmessage = refresh;
      this.ticker.postMessage({ start: interval });
    } catch {
      this.fallbackTimer = window.setInterval(refresh, interval);
    }
  }

  openPen(): void {
    if (!this.primary || this.state === 'stopped') return;
    const { canvas } = this.primary;
    this.ink ??= new RecordingInk(canvas.width, canvas.height, () => this.drawFrame(true));
    this.ink.open(canvas);
  }

  private outputs(): RecordingOutput[] {
    return [this.primary, this.clean].filter((o): o is RecordingOutput => !!o);
  }

  private drawFrame(force = false): void {
    if (!this.primary || this.state === 'stopped') return;
    const now = performance.now();
    if (!force && now - this.lastDraw < this.frameInterval - 2) return;
    this.lastDraw = now;
    const stamp = Math.round(now * 1000);
    if (this.state === 'paused' && !force) {
      // Keep the output clock running with the last visible picture while the recorders are paused.
      this.primary.frameReady(stamp);
      this.clean?.frameReady(stamp);
      return;
    }
    const { ctx, canvas } = this.primary;
    const cw = { w: canvas.width, h: canvas.height };
    const base = this.clean ?? this.primary;
    const sv = this.screen.image;
    base.ctx.fillStyle = '#000';
    base.ctx.fillRect(0, 0, cw.w, cw.h);
    if (sv && this.screen.width) {
      const r = fitRect({ w: this.screen.width, h: this.screen.height }, cw);
      base.ctx.drawImage(sv, r.x, r.y, r.w, r.h);
    }
    const cam = this.camera?.image;
    if (this.clean) ctx.drawImage(this.clean.canvas, 0, 0);
    if (cam && this.camera?.width) {
      const b = bubbleRect(this.opts.bubble, cw);
      const crop = coverCrop({ w: this.camera.width, h: this.camera.height }, { w: b.w, h: b.h });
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
    if (this.ink?.visible) {
      ctx.drawImage(this.ink.layer, 0, 0);
      this.clean?.ctx.drawImage(this.ink.layer, 0, 0);
    }
    this.primary.frameReady(stamp);
    this.clean?.frameReady(stamp);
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
    if (this.state !== 'ready' || !this.primary || !this.mime) throw new CaptureError('Recording setup did not finish. Please try again.', 'other');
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
      hasCamera: !!this.camera,
      width: this.primary.canvas.width,
      height: this.primary.canvas.height,
      chunks: 0,
    };
    try {
      await putMeta(meta);
    } catch (err) {
      throw new CaptureError('Loopcast could not save to this browser. Free up some disk space or leave private browsing, then try again.', 'storage');
    }
    this.checkDisplay();
    const primary = this.primary;
    primary.recorder.addEventListener('dataavailable', () => {
      if (!primary.writer.error && this.state !== 'stopped') {
        void updateMeta(this.id, { duration: Math.round(this.elapsed * 10) / 10, size: primary.writer.bytes, chunks: primary.writer.count }).catch(() => undefined);
      }
    });
    for (const output of this.outputs()) output.recorder.start(1000);
    this.drawFrame(true);
    this.segmentStart = performance.now();
    this.state = 'recording';
  }

  pause(): void {
    if (this.state !== 'recording') return;
    this.accumulated = this.elapsed;
    for (const o of this.outputs()) o.recorder.pause();
    this.state = 'paused';
  }

  resume(): void {
    if (this.state !== 'paused') return;
    this.segmentStart = performance.now();
    this.state = 'recording';
    this.drawFrame(true);
    for (const o of this.outputs()) o.recorder.resume();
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
      await Promise.all(this.outputs().map(o => o.stop()));
      if (!wasRecording || !this.primary) return undefined;
      this.dispose();
      const [blob, screen] = await Promise.all([this.primary.assemble(), this.clean?.assemble()]);
      if (!blob) throw new CaptureError('Nothing was recorded. Try recording for at least a second.', 'other');
      const saved = await prepareRecordedAudio(blob, screen, Math.round(duration * 10) / 10, this.hasAudio);
      if (this.hasAudio && !saved.timingRepaired) this.timingNotice = 'Saved the original audio because this browser could not rebuild its timing.';
      const meta = await finalizeRecording(this.id, saved.blob, {
        duration: saved.duration, mime: saved.blob.type, timingRepaired: saved.timingRepaired,
        thumb: this.thumb, chunks: this.primary.writer.count,
      }, saved.screen);
      return meta;
    } finally {
      this.dispose();
    }
  }

  /** Stops everything and removes the unfinished recording. */
  async cancel(): Promise<void> {
    this.state = 'stopped';
    await Promise.allSettled(this.outputs().map(o => o.stop()));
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
    if (this.disposed) return;
    this.disposed = true;
    this.ticker?.postMessage({ start: 0 });
    this.ticker?.terminate();
    this.ticker = undefined;
    if (this.fallbackTimer) clearInterval(this.fallbackTimer);
    this.ink?.close();
    this.screen.close();
    this.camera?.close();
    for (const o of this.outputs()) o.close();
    for (const s of [this.display, this.opts.micStream, this.opts.camStream]) s?.getTracks().forEach((t) => t.stop());
    this.mixedAudio?.stop();
    this.disposeAudio();
  }
}
