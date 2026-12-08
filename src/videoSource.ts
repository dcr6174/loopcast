// Keep one current frame. Hardware timing compensation can hold a short, bounded queue.
type Processor = new (options: { track: MediaStreamTrack; maxBufferSize: number }) => { readable: ReadableStream<VideoFrame> };
type Frame = VideoFrame | HTMLCanvasElement | HTMLVideoElement;

function release(frame?: Frame): void {
  if (frame && 'close' in frame) frame.close();
}

export class VideoSource {
  private reader?: ReadableStreamDefaultReader<VideoFrame>;
  private frame?: Frame;
  private video?: HTMLVideoElement;
  private closed = false;
  private callback?: number;
  private timer?: number;
  private timestamp = 0;
  private receivedAt = 0;
  private clockOffset = 0;
  private pending = new Map<number, Frame>();

  get image(): Frame | undefined { return this.frame; }
  get presentationTime(): number {
    // Continue the source clock between updates (static screens and pen strokes).
    return Math.round(this.timestamp + (performance.now() - this.receivedAt) * 1000);
  }
  get width(): number {
    const f = this.frame;
    return !f ? 0 : 'displayWidth' in f ? f.displayWidth : 'videoWidth' in f ? f.videoWidth : f.width;
  }
  get height(): number {
    const f = this.frame;
    return !f ? 0 : 'displayHeight' in f ? f.displayHeight : 'videoHeight' in f ? f.videoHeight : f.height;
  }

  async open(track: MediaStreamTrack, onFrame: () => void, delay: number): Promise<void> {
    const Processor = (window as Window & { MediaStreamTrackProcessor?: Processor }).MediaStreamTrackProcessor;
    let rejectWait!: (e: Error) => void;
    let ready!: () => void;
    const first = new Promise<void>((resolve, reject) => { ready = resolve; rejectWait = reject; });
    const ended = () => rejectWait(new Error('A video input did not deliver a frame. Check the selected device and try again.'));
    const deadline = window.setTimeout(ended, 6500 + delay);
    track.addEventListener('ended', ended, { once: true });
    const present = (frame: Frame) => {
      const expected = this.presentationTime;
      this.receivedAt = performance.now();
      const stamp = 'timestamp' in frame ? frame.timestamp + delay * 1000 : this.receivedAt * 1000;
      // A browser can restart a track's clock after a surface switch. Keep the encoder timeline continuous.
      if (this.frame && Math.abs(stamp + this.clockOffset - expected) > 500_000) this.clockOffset = expected - stamp;
      this.timestamp = stamp + this.clockOffset;
      release(this.frame);
      this.frame = frame;
      ready();
      onFrame();
    };
    let last = -Infinity;
    const receive = (frame: Frame) => {
      if (this.closed) { release(frame); return; }
      if (!delay) { present(frame); return; }
      const now = performance.now();
      // Cap buffered frames when a large hardware correction is selected.
      if (now - last < delay / 12 || this.pending.size >= 13) { release(frame); return; }
      last = now;
      if (frame instanceof HTMLVideoElement) {
        const copy = document.createElement('canvas');
        copy.width = frame.videoWidth; copy.height = frame.videoHeight;
        copy.getContext('2d')!.drawImage(frame, 0, 0);
        frame = copy;
      }
      const id = window.setTimeout(() => { this.pending.delete(id); present(frame); }, delay);
      this.pending.set(id, frame);
    };
    try {
      if (Processor) {
        try { this.reader = new Processor({ track, maxBufferSize: 1 }).readable.getReader(); }
        catch { /* Some browsers expose the constructor for selected track types only. */ }
      }
      if (this.reader) {
        const read = async () => {
          while (!this.closed) {
            const { done, value } = await this.reader!.read();
            if (done) { ended(); return; }
            receive(value);
          }
        };
        void read().catch(ended);
      } else {
        const video = this.video = document.createElement('video');
        video.muted = video.playsInline = true;
        video.srcObject = new MediaStream([track]);
        void video.play().catch(ended);
        const sample = () => { if (!this.closed && video.readyState >= 2) receive(video); };
        video.addEventListener('loadeddata', sample, { once: true });
        if (typeof video.requestVideoFrameCallback === 'function') {
          const presented = () => {
            if (this.closed) return;
            sample();
            this.callback = video.requestVideoFrameCallback(presented);
          };
          this.callback = video.requestVideoFrameCallback(presented);
        } else this.timer = window.setInterval(sample, 1000 / 30);
      }
      await first;
    } finally {
      clearTimeout(deadline);
      track.removeEventListener('ended', ended);
    }
  }

  close(): void {
    this.closed = true;
    clearInterval(this.timer);
    for (const [id, frame] of this.pending) { clearTimeout(id); release(frame); }
    this.pending.clear();
    void this.reader?.cancel().catch(() => undefined);
    release(this.frame);
    this.frame = undefined;
    if (this.video) {
      if (this.callback !== undefined) this.video.cancelVideoFrameCallback(this.callback);
      this.video.srcObject = null;
    }
  }
}
