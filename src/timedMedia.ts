import {
  BlobSource, Conversion, EncodedPacketSink, Input, WEBM, MP4, Mp4OutputFormat, Output, Quality,
  getFirstEncodableAudioCodec, StreamTarget, WebMOutputFormat, type ConversionAudioOptions, type ConversionVideoOptions,
} from 'mediabunny';
import { captionPainter } from './captionVideo';
import type { EncodeOptions } from './media';
import { AudioTimeline, PacketClock } from './audioTiming';
export { retimeCues } from './audioTiming';

/** Mux using media timestamps. Keep encoded video when no cut or overlay requires new frames. */
export async function timedMedia(blob: Blob, options: EncodeOptions, wholeFile = false) {
  const input = new Input({ source: new BlobSource(blob), formats: [MP4, WEBM] });
  let file = new Blob();
  // The muxer can seek back to update headers. Blob slices share immutable storage.
  const target = new StreamTarget(new WritableStream({
    write({ position, data }) {
      const padding = position > file.size ? new Uint8Array(position - file.size) : new Uint8Array(0);
      file = new Blob([file.slice(0, position), padding, new Uint8Array(data), file.slice(position + data.byteLength)]);
    },
  }), { chunked: true, chunkSize: 2 ** 20 });
  const mp4 = /mp4/i.test(options.mime);
  const output = new Output({ target, format: mp4 ? new Mp4OutputFormat({ fastStart: false }) : new WebMOutputFormat() });
  const audio = new AudioTimeline();
  let clock: PacketClock | undefined;
  let conversion: Conversion | undefined;
  const abort = () => { if (conversion?.state === 'executing') void conversion.cancel().catch(() => undefined); };
  try {
    options.signal?.throwIfAborted();
    const video: ConversionVideoOptions = { discard: !options.video };
    if (options.video && options.captions?.length) {
      const track = await input.getPrimaryVideoTrack();
      if (!track) throw new Error('Missing video track.');
      const canvas = document.createElement('canvas');
      canvas.width = await track.getDisplayWidth();
      canvas.height = await track.getDisplayHeight();
      const ctx = canvas.getContext('2d', { alpha: false })!;
      const paint = await captionPainter(canvas, options.captions);
      video.process = sample => {
        sample.draw(ctx, 0, 0);
        paint(sample.timestamp + options.start);
        return canvas;
      };
    }
    const audioOptions: ConversionAudioOptions = { discard: !options.hasAudio };
    if (options.hasAudio && !options.timingRepaired) {
      const track = await input.getPrimaryAudioTrack();
      if (!track) throw new Error('Missing audio track.');
      const codec = await track.getCodec();
      const rate = await track.getSampleRate();
      const quality = new Quality({ bitrate: 128000 });
      const encoder = await getFirstEncodableAudioCodec(mp4 ? (codec === 'opus' ? ['opus', 'aac'] : ['aac', 'opus']) : ['opus'], {
        quality, sampleRate: rate, numberOfChannels: await track.getNumberOfChannels(),
      });
      if (!encoder) throw new Error('This browser needs an AAC or Opus encoder to repair the audio.');
      audioOptions.codec = encoder;
      if (codec === 'opus' || codec === 'aac') clock = new PacketClock(new EncodedPacketSink(track), options.start);
      audioOptions.forceTranscode = true;
      audioOptions.quality = quality;
      audioOptions.process = async sample => {
        // Resampled blocks no longer correspond one-to-one with source packets.
        const stamp = clock && sample.sampleRate === rate ? await clock.timestamp(sample.timestamp) : sample.timestamp;
        return audio.align(sample, stamp);
      };
    }
    conversion = await Conversion.init({ input, output, video, audio: audioOptions, showWarnings: false,
      trim: wholeFile ? { start: 0 } : { start: options.start, end: options.end },
    });
    if (!conversion.isValid || (options.video && !conversion.utilizedTracks.some(t => t.type === 'video')) ||
        (options.hasAudio && !conversion.utilizedTracks.some(t => t.type === 'audio'))) {
      throw new Error('This browser cannot encode the requested tracks.');
    }
    options.signal?.throwIfAborted();
    options.signal?.addEventListener('abort', abort, { once: true });
    conversion.onProgress = options.onProgress;
    await conversion.execute();
    const mime = await output.getMimeType();
    const duration = wholeFile ? await input.computeDuration() : options.end - options.start;
    return { blob: file.slice(0, file.size, mime), changes: audio.changes, duration };
  } finally {
    options.signal?.removeEventListener('abort', abort);
    await clock?.close();
    input.dispose();
  }
}

/** Repair both saved variants before committing either one to the library. */
export async function repairRecordingAudio(blob: Blob, screen?: Blob, signal?: AbortSignal, progress?: (fraction: number) => void) {
  const repair = (source: Blob, pass: number) => timedMedia(source, {
    start: 0, end: Infinity, video: true, hasAudio: true, sourceMime: source.type, mime: source.type, signal,
    onProgress: progress && (fraction => progress((pass + fraction) / (screen ? 2 : 1))),
  }, true);
  const primary = await repair(blob, 0);
  const alternate = screen ? await repair(screen, 1) : undefined;
  return { ...primary, screen: alternate?.blob };
}
