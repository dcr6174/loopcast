import { describe, expect, it } from 'vitest';
import { encodeWav, floatToInt16, mixToMono, wavSize } from '../src/lib/wav';

const text = (b: Uint8Array, o: number, n: number) => String.fromCharCode(...b.slice(o, o + n));

describe('encodeWav', () => {
  it('writes a valid RIFF/WAVE header', () => {
    const wav = encodeWav([new Float32Array([0, 0.5, -0.5, 1])], 44_100);
    const dv = new DataView(wav.buffer);
    expect(text(wav, 0, 4)).toBe('RIFF');
    expect(text(wav, 8, 4)).toBe('WAVE');
    expect(text(wav, 12, 4)).toBe('fmt ');
    expect(dv.getUint32(4, true)).toBe(wav.length - 8);
    expect(dv.getUint16(20, true)).toBe(1); // PCM
    expect(dv.getUint16(22, true)).toBe(1); // mono
    expect(dv.getUint32(24, true)).toBe(44_100);
    expect(dv.getUint32(28, true)).toBe(88_200);
    expect(dv.getUint16(32, true)).toBe(2);
    expect(dv.getUint16(34, true)).toBe(16);
    expect(text(wav, 36, 4)).toBe('data');
    expect(dv.getUint32(40, true)).toBe(8);
    expect(wav.length).toBe(wavSize(4));
  });

  it('writes the sample data as 16-bit little endian', () => {
    const wav = encodeWav([new Float32Array([0, 0.5, -0.5, 1, -1, 2])], 8000);
    const dv = new DataView(wav.buffer);
    const s = Array.from({ length: 6 }, (_, i) => dv.getInt16(44 + i * 2, true));
    expect(s).toEqual([0, 16384, -16384, 32767, -32768, 32767]);
  });

  it('interleaves stereo channels', () => {
    const wav = encodeWav([new Float32Array([1, 0]), new Float32Array([-1, 0.5])], 8000);
    const dv = new DataView(wav.buffer);
    expect(dv.getUint16(22, true)).toBe(2);
    expect(dv.getUint16(32, true)).toBe(4);
    expect([0, 1, 2, 3].map((i) => dv.getInt16(44 + i * 2, true))).toEqual([32767, -32768, 0, 16384]);
    expect(wav.length).toBe(wavSize(2, 2));
  });

  it('handles empty input and bad samples', () => {
    expect(encodeWav([], 8000).length).toBe(44);
    expect(floatToInt16(NaN)).toBe(0);
    expect(floatToInt16(-3)).toBe(-32768);
  });

  it('mixes to mono', () => {
    expect(Array.from(mixToMono([new Float32Array([1, 0]), new Float32Array([0, 1])]))).toEqual([0.5, 0.5]);
    expect(mixToMono([]).length).toBe(0);
  });
});
