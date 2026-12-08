import { describe, expect, it } from 'vitest';
import { buildDownloadItems, groupItems, type DownloadContext } from '../src/lib/downloads';

const base: DownloadContext = {
  duration: 60,
  size: 6_000_000,
  mime: 'video/webm;codecs=vp9,opus',
  hasAudio: true,
  hasTranscript: false,
  canMp4: true,
  canWebm: true,
  audioMime: { mime: 'audio/webm;codecs=opus', ext: 'webm', label: 'WebM/Opus' },
};

describe('buildDownloadItems', () => {
  it('offers the original, a conversion and audio choices with sizes', () => {
    const items = buildDownloadItems(base);
    const kinds = items.map((i) => i.kind);
    expect(kinds).toEqual(['video-original', 'video-convert', 'audio-wav', 'audio-encoded']);
    expect(items[0]).toMatchObject({ type: 'WEBM', size: 6_000_000 });
    expect(items[1]).toMatchObject({ type: 'MP4', slow: true });
    expect(items[2]).toMatchObject({ type: 'WAV', size: 44 + 60 * 48_000 * 2 });
    expect(items[3].size).toBe(960_000);
  });
  it('converts the other way for an mp4 original and hides unsupported targets', () => {
    const mp4 = buildDownloadItems({ ...base, mime: 'video/mp4;codecs=avc1' });
    expect(mp4[1]).toMatchObject({ kind: 'video-convert', type: 'WEBM' });
    expect(buildDownloadItems({ ...base, canMp4: false }).some((i) => i.kind === 'video-convert')).toBe(false);
  });
  it('greys out audio items when there is no audio track', () => {
    const items = buildDownloadItems({ ...base, hasAudio: false });
    for (const i of items.filter((x) => x.group === 'Audio only')) {
      expect(i.disabled).toBe(true);
      expect(i.reason).toMatch(/no audio/i);
    }
    expect(items[0].disabled).toBeUndefined();
  });
  it('omits compressed audio when MediaRecorder cannot do it', () => {
    expect(buildDownloadItems({ ...base, audioMime: undefined }).some((i) => i.kind === 'audio-encoded')).toBe(false);
  });
  it('shows transcript items only when a transcript exists', () => {
    expect(buildDownloadItems(base).some((i) => i.group === 'Transcript')).toBe(false);
    const t = buildDownloadItems({ ...base, hasTranscript: true, transcriptBytes: { srt: 10, vtt: 11, txt: 5 } });
    expect(t.filter((i) => i.group === 'Transcript').map((i) => i.type)).toEqual(['SRT', 'VTT', 'TXT']);
  });
  it('shows a trimmed copy only for a real trim', () => {
    expect(buildDownloadItems({ ...base, trimSeconds: 60 }).some((i) => i.kind === 'trimmed')).toBe(false);
    const t = buildDownloadItems({ ...base, trimSeconds: 30 }).find((i) => i.kind === 'trimmed');
    expect(t?.size).toBe(3_000_000);
  });
  it('offers both stored camera variants and their subtitled exports', () => {
    const items = buildDownloadItems({ ...base, hasCamera: true, screenBytes: 1000, hasTranscript: true });
    expect(items[0].label).toBe('With camera bubble');
    expect(items.find(i => i.kind === 'video-screen')?.size).toBe(1000);
    expect(items.some(i => i.kind === 'video-screen-captioned')).toBe(true);
    expect(buildDownloadItems({ ...base, hasCamera: true }).some(i => i.kind === 'video-screen')).toBe(false);
  });
  it('groups in order', () => {
    const g = groupItems(buildDownloadItems({ ...base, hasTranscript: true, trimSeconds: 10 }));
    expect(g.map((x) => x.group)).toEqual(['Video', 'Subtitled video', 'Audio only', 'Transcript', 'Trim']);
  });
});
