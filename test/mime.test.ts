import { describe, expect, it } from 'vitest';
import { baseMime, extensionFor, needsDurationFix, pickMime } from '../src/lib/mime';

describe('pickMime', () => {
  it('prefers mp4/h264 when supported', () => {
    const c = pickMime((m) => m.startsWith('video/mp4') || m.startsWith('video/webm'));
    expect(c?.ext).toBe('mp4');
    expect(c?.mime).toContain('avc1');
  });
  it('falls back to webm vp9 then vp8', () => {
    expect(pickMime((m) => m === 'video/webm;codecs=vp9,opus' || m === 'video/webm')?.mime).toBe('video/webm;codecs=vp9,opus');
    expect(pickMime((m) => m === 'video/webm;codecs=vp8,opus')?.mime).toBe('video/webm;codecs=vp8,opus');
  });
  it('uses plain webm as a last resort and undefined when nothing works', () => {
    expect(pickMime((m) => m === 'video/webm')?.mime).toBe('video/webm');
    expect(pickMime(() => false)).toBeUndefined();
  });
  it('survives a throwing probe', () => {
    expect(
      pickMime((m) => {
        if (m.includes('mp4')) throw new Error('nope');
        return m === 'video/webm;codecs=vp8';
      })?.mime,
    ).toBe('video/webm;codecs=vp8');
  });
});

describe('mime helpers', () => {
  it('maps extensions and base types', () => {
    expect(extensionFor('video/mp4;codecs=avc1')).toBe('mp4');
    expect(extensionFor('video/webm;codecs=vp9')).toBe('webm');
    expect(baseMime('Video/WebM;codecs=vp9,opus')).toBe('video/webm');
    expect(needsDurationFix('video/webm;codecs=vp8')).toBe(true);
    expect(needsDurationFix('video/mp4')).toBe(false);
  });
});
