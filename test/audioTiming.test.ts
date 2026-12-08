import { describe, expect, it } from 'vitest';
import { AudioSample, EncodedPacket } from 'mediabunny';
import { AudioTimeline, PacketClock, retimeCues } from '../src/audioTiming';

function block(frames = 960) {
  return new AudioSample({ data: new Float32Array(frames).fill(1), format: 'f32', sampleRate: 48000, numberOfChannels: 1, timestamp: 0 });
}

describe('audio across recording interruptions', () => {
  it('uses packet timestamps even when the decoder returns a continuous clock', async () => {
    const packets = [0, .06, .12, .27, .33].map(t => new EncodedPacket(new Uint8Array(), 'key', t, .06));
    const clock = new PacketClock({
      getPacket: async t => packets.filter(p => p.timestamp <= t).at(-1) ?? null,
      getFirstPacket: async () => packets[0],
      packets: async function* (start) { yield* packets.slice(start ? packets.indexOf(start) : 0); },
    }, 0);
    // An Opus decoder can consume an entire packet plus part of the next as priming.
    const stamps = [];
    for (const time of [.08, .12, .18, .24]) stamps.push(await clock.timestamp(time));
    expect(stamps).toEqual([.08, .12, .27, .33]);
    await clock.close();
  });

  it('inserts silence at repeated gaps and tolerates small timestamp jitter', () => {
    const audio = new AudioTimeline();
    const stamps = [0, .022, .09, .11, .16];
    const lengths: number[] = [];
    for (const t of stamps) {
      const input = block();
      const out = audio.align(input, t);
      for (const sample of [out].flat()) {
        if (!sample) continue;
        lengths.push(sample.numberOfFrames);
        sample.close();
      }
    }
    expect(lengths).toEqual([960, 960, 2400, 960, 960, 1440, 960]);
    expect(audio.changes).toHaveLength(2);
    const cues = [{ start: .03, end: .07, text: 'one' }, { start: .09, end: .12, text: 'రెండు' }];
    const fixed = retimeCues(cues, audio.changes, .18);
    expect(fixed.map(s => s.text)).toEqual(cues.map(s => s.text));
    expect(fixed[0].end).toBeCloseTo(.12);
    expect(fixed[1].start).toBeCloseTo(.17);
    expect(fixed[1].end).toBe(.18);
  });

  it('removes overlapping PCM and keeps the next retained frame contiguous', () => {
    const audio = new AudioTimeline();
    const first = block(2880);
    audio.align(first, 0);
    first.close();
    const duplicate = block();
    expect(audio.align(duplicate, .02)).toBeNull();
    duplicate.close();
    const overlap = block(2880);
    const kept = audio.align(overlap, .04) as AudioSample;
    expect(kept.timestamp).toBe(.06);
    expect(kept.numberOfFrames).toBe(1920);
    overlap.close();
    kept.close();
  });
});
