// Browser media helpers: thumbnails, duration repair, re-encoding, audio extraction.
import { encodeWav, mixToMono } from './lib/wav';
import { captionVideo } from './captionVideo';
import type { Segment } from './lib/subtitles';
import { needsDurationFix } from './lib/mime';

export function makeVideo(blob: Blob): { video: HTMLVideoElement; url: string } {
  const url = URL.createObjectURL(blob);
  const video = document.createElement('video');
  video.preload = 'auto';
  video.playsInline = true;
  video.src = url;
  return { video, url };
}

export function whenLoaded(video: HTMLVideoElement): Promise<void> {
  if (video.readyState >= 1) return Promise.resolve();
  return new Promise((resolve, reject) => {
    video.addEventListener('loadedmetadata', () => resolve(), { once: true });
    video.addEventListener('error', () => reject(new Error('This video could not be opened.')), { once: true });
  });
}

function seekTo(video: HTMLVideoElement, t: number): Promise<void> {
  return new Promise((resolve) => {
    if (Math.abs(video.currentTime - t) < 0.01 && video.readyState >= 2) return resolve();
    video.addEventListener('seeked', () => resolve(), { once: true });
    video.currentTime = t;
  });
}

/** MediaRecorder webm has no duration header: force the browser to find the end so duration is finite. */
export async function fixDuration(video: HTMLVideoElement, mime: string): Promise<void> {
  await whenLoaded(video);
  if (Number.isFinite(video.duration) || !needsDurationFix(mime)) return;
  await new Promise<void>((resolve) => {
    const done = () => {
      video.removeEventListener('timeupdate', done);
      resolve();
    };
    video.addEventListener('timeupdate', done);
    video.currentTime = 1e101;
    setTimeout(done, 4000);
  });
  await seekTo(video, 0);
}

/** A small JPEG of the video near its start. */
export async function makeThumb(blob: Blob, mime: string): Promise<Blob | undefined> {
  const { video, url } = makeVideo(blob);
  video.muted = true;
  try {
    await fixDuration(video, mime);
    const d = Number.isFinite(video.duration) ? video.duration : 1;
    await seekTo(video, Math.min(1, d / 3));
    return await frameToJpeg(video, 480);
  } catch {
    return undefined;
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}

export function frameToJpeg(source: CanvasImageSource & { videoWidth?: number; videoHeight?: number; width?: number | SVGAnimatedLength; height?: number | SVGAnimatedLength }, maxW: number): Promise<Blob | undefined> {
  const sw = (source.videoWidth ?? (source.width as number)) || 640;
  const sh = (source.videoHeight ?? (source.height as number)) || 360;
  const scale = Math.min(1, maxW / sw);
  const c = document.createElement('canvas');
  c.width = Math.max(2, Math.round(sw * scale));
  c.height = Math.max(2, Math.round(sh * scale));
  c.getContext('2d')!.drawImage(source, 0, 0, c.width, c.height);
  return new Promise((resolve) => c.toBlob((b) => resolve(b ?? undefined), 'image/jpeg', 0.78));
}

/** Preserve the recording if this browser lacks a codec needed to rebuild its audio. */
export async function prepareRecordedAudio(blob: Blob, screen: Blob | undefined, duration: number, hasAudio: boolean) {
  if (hasAudio) {
    try {
      const { repairRecordingAudio } = await import('./timedMedia');
      const fixed = await repairRecordingAudio(blob, screen);
      return { blob: fixed.blob, screen: fixed.screen, duration: fixed.duration, timingRepaired: true };
    } catch (error) {
      console.warn('Saving captured tracks with their original timing.', error);
    }
  }
  return { blob, screen, duration, timingRepaired: false };
}

export interface EncodeOptions {
  /** Seconds. */
  start: number;
  end: number;
  mime: string;
  /** Video included; false = audio only. */
  video: boolean;
  hasAudio: boolean;
  sourceMime: string;
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
  captions?: Segment[];
  timingRepaired?: boolean;
}

/** Use the file's presentation timestamps when the browser supports offline encoding. */
export async function reencodeRange(blob: Blob, o: EncodeOptions): Promise<Blob> {
  o.signal?.throwIfAborted();
  if (o.video && typeof VideoDecoder !== 'undefined') {
    try {
      const { timedMedia } = await import('./timedMedia');
      return (await timedMedia(blob, o)).blob;
    } catch (error) {
      o.signal?.throwIfAborted();
      console.warn('Timestamp-based export unavailable. Using playback capture.', error);
    }
  }
  // Compatibility path for devices without the necessary WebCodecs decoder or encoder.
  const { video, url } = makeVideo(blob);
  let ctx: AudioContext | undefined;
  let recorder: MediaRecorder | undefined;
  let subtitles: Awaited<ReturnType<typeof captionVideo>> | undefined;
  const tracks: MediaStreamTrack[] = [];
  try {
    await fixDuration(video, o.sourceMime);
    const total = Number.isFinite(video.duration) ? video.duration : o.end;
    const end = Math.min(o.end, total);
    await seekTo(video, o.start);
    if (o.signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    if (o.video && o.captions?.length) {
      subtitles = await captionVideo(video, o.captions);
      tracks.push(subtitles.track);
    } else if (o.video) {
      const stream = (video as HTMLVideoElement & { captureStream(): MediaStream }).captureStream();
      tracks.push(...stream.getVideoTracks());
    }
    if (o.hasAudio) {
      ctx = new AudioContext({ latencyHint: 'interactive' });
      await ctx.resume();
      const src = ctx.createMediaElementSource(video);
      const dest = ctx.createMediaStreamDestination();
      src.connect(dest);
      tracks.push(...dest.stream.getAudioTracks());
    }
    const parts: Blob[] = [];
    recorder = new MediaRecorder(new MediaStream(tracks), { mimeType: o.mime, videoBitsPerSecond: 4_000_000, audioBitsPerSecond: 128_000 });
    recorder.ondataavailable = (e) => e.data.size && parts.push(e.data);
    const stopped = new Promise<void>((resolve) => (recorder!.onstop = () => resolve()));
    recorder.start(1000);
    await video.play();
    await new Promise<void>((resolve, reject) => {
      const tick = window.setInterval(() => {
        if (o.signal?.aborted) {
          clearInterval(tick);
          reject(new DOMException('Cancelled', 'AbortError'));
          return;
        }
        o.onProgress?.(Math.min(1, Math.max(0, (video.currentTime - o.start) / Math.max(0.1, end - o.start))));
        if (video.currentTime >= end - 0.02 || video.ended) {
          clearInterval(tick);
          resolve();
        }
      }, 100);
      video.addEventListener('error', () => {
        clearInterval(tick);
        reject(new Error('Playback failed while saving the copy.'));
      });
    });
    video.pause();
    if (recorder.state !== 'inactive') recorder.stop();
    await stopped;
    o.onProgress?.(1);
    return new Blob(parts, { type: o.mime });
  } finally {
    if (recorder && recorder.state !== 'inactive') recorder.stop();
    subtitles?.close();
    tracks.forEach(t => t.stop());
    video.pause();
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
    void ctx?.close();
  }
}

export async function decodeAudioBuffer(blob: Blob): Promise<AudioBuffer> {
  const ctx = new AudioContext();
  try {
    return await ctx.decodeAudioData(await blob.arrayBuffer());
  } catch {
    throw new Error('The audio in this recording could not be read.');
  } finally {
    void ctx.close();
  }
}

/** Extracts the audio as a mono 16-bit WAV, fully offline. */
export async function extractWav(blob: Blob): Promise<Blob> {
  const buf = await decodeAudioBuffer(blob);
  const channels = Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i));
  const mono = mixToMono(channels);
  return new Blob([encodeWav([mono], buf.sampleRate) as Uint8Array<ArrayBuffer>], { type: 'audio/wav' });
}

export function pickAudioMime(): { mime: string; ext: 'm4a' | 'webm'; label: string } | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined;
  if (MediaRecorder.isTypeSupported('audio/mp4;codecs=mp4a.40.2') || MediaRecorder.isTypeSupported('audio/mp4')) {
    return { mime: MediaRecorder.isTypeSupported('audio/mp4;codecs=mp4a.40.2') ? 'audio/mp4;codecs=mp4a.40.2' : 'audio/mp4', ext: 'm4a', label: 'M4A' };
  }
  if (MediaRecorder.isTypeSupported('audio/webm;codecs=opus')) return { mime: 'audio/webm;codecs=opus', ext: 'webm', label: 'WebM/Opus' };
  return undefined;
}
