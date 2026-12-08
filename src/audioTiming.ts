import { AudioSample, type EncodedPacket, type EncodedPacketSink } from 'mediabunny';
import type { Segment } from './lib/subtitles';

export interface TimingPoint { decoded: number; offset: number; floor: number }

// Chromium can return contiguous PCM timestamps across an encoded packet gap.
// AAC and Opus from MediaRecorder produce one decoded block per audible packet.
export class PacketClock {
  private packets?: AsyncGenerator<EncodedPacket, void>;
  constructor(private readonly sink: Pick<EncodedPacketSink, 'getPacket' | 'getFirstPacket' | 'packets'>, private readonly start: number) {}

  async timestamp(decodedTime: number): Promise<number> {
    if (!this.packets) {
      const sink = this.sink;
      const packet = await sink.getPacket(this.start + decodedTime, { metadataOnly: true })
        ?? await sink.getFirstPacket({ metadataOnly: true });
      if (!packet) return decodedTime;
      this.packets = sink.packets(packet, undefined, { metadataOnly: true });
      await this.packets.next();
      // The first decoded block can start inside a packet due to codec priming or a trim.
      return decodedTime;
    }
    const next = await this.packets.next();
    return next.done ? decodedTime : next.value.timestamp - this.start;
  }

  async close() { await this.packets?.return(); }
}

// Audio decoders return PCM in packet order. Some players concatenate those samples
// across a capture interruption, even when the file timestamps contain a gap.
export class AudioTimeline {
  private frames = 0;
  private decoded = 0;
  readonly changes: TimingPoint[] = [];

  align(sample: AudioSample, timestamp: number): AudioSample | AudioSample[] | null {
    const rate = sample.sampleRate;
    const target = Math.round(timestamp * rate);
    const delta = target - this.frames;
    const count = sample.numberOfFrames;
    const outputs: AudioSample[] = [];
    const decoded = this.decoded;
    this.decoded += count / rate;
    // Ignore small arrival-time jitter. Correct accumulated error against the clock,
    // never against the previous packet's noisy timestamp.
    const adjust = Math.abs(delta) > rate * .015 ? delta : 0;
    for (let remaining = adjust; remaining > 0;) {
      const frames = Math.min(remaining, rate);
      outputs.push(new AudioSample({ data: new Float32Array(frames * sample.numberOfChannels),
        format: 'f32', numberOfChannels: sample.numberOfChannels, sampleRate: rate, timestamp: this.frames / rate }));
      this.frames += frames;
      remaining -= frames;
    }
    const skip = Math.min(count, Math.max(0, -adjust));
    if (adjust) {
      const floor = this.frames / rate;
      this.changes.push({ decoded, offset: floor - skip / rate - decoded, floor });
    }
    if (skip === count) return null;
    const kept = skip ? sample.trim(skip, count) : sample;
    kept.setTimestamp(this.frames / rate);
    this.frames += kept.numberOfFrames;
    return outputs.length ? [...outputs, kept] : kept;
  }
}

export function retimeCues(cues: Segment[], changes: TimingPoint[], duration: number): Segment[] {
  function corrected(time: number) {
    let lo = 0;
    let hi = changes.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (changes[mid].decoded <= time) lo = mid + 1;
      else hi = mid;
    }
    const point = changes[lo - 1];
    // Cues within discarded overlapping samples map to the join.
    const mapped = point ? Math.max(point.floor, time + point.offset) : time;
    return Math.max(0, Math.min(duration, mapped));
  }
  return cues.map(c => ({ ...c, start: corrected(c.start), end: corrected(c.end) })).filter(c => c.end > c.start);
}
