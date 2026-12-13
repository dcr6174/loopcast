import { describe, expect, it } from 'vitest';
import { formatTimestamp, normalizeCues, shortStamp, toSRT, toTXT, toVTT, trimCues, type Segment } from '../src/lib/subtitles';

const segs: Segment[] = [
  { start: 0, end: 2.5, text: 'Hello there.' },
  { start: 2.5, end: 4, text: '  How   are you? ' },
  { start: 3725.5, end: 3727, text: 'Late line --> arrow' },
];

describe('timestamps', () => {
  it('formats SRT and VTT stamps', () => {
    expect(formatTimestamp(0)).toBe('00:00:00,000');
    expect(formatTimestamp(62.345)).toBe('00:01:02,345');
    expect(formatTimestamp(3725.5, '.')).toBe('01:02:05.500');
    expect(formatTimestamp(-1)).toBe('00:00:00,000');
    expect(formatTimestamp(NaN)).toBe('00:00:00,000');
  });
  it('formats short stamps', () => {
    expect(shortStamp(65)).toBe('1:05');
    expect(shortStamp(3725)).toBe('1:02:05');
  });
});

describe('exports', () => {
  it('clips cues across both trim boundaries and moves them onto the copy timeline', () => {
    expect(trimCues(segs, 1, 3)).toEqual([
      { start: 0, end: 1.5, text: segs[0].text },
      { start: 1.5, end: 2, text: segs[1].text },
    ]);
    expect(trimCues(segs, 4, 10)).toEqual([]);
  });
  it('writes SRT with numbered cues', () => {
    const srt = toSRT(segs);
    expect(srt.startsWith('1\n00:00:00,000 --> 00:00:02,500\nHello there.\n\n2\n')).toBe(true);
    expect(srt).toContain('How are you?');
    expect(srt).toContain('3\n01:02:05,500 --> 01:02:07,000');
  });
  it('writes VTT with header and dots', () => {
    const vtt = toVTT(segs);
    expect(vtt.startsWith('WEBVTT\n\n00:00:00.000 --> 00:00:02.500\n')).toBe(true);
    expect(vtt).toContain('Late line -> arrow');
  });
  it('writes TXT with or without stamps', () => {
    expect(toTXT(segs)).toBe('Hello there.\nHow are you?\nLate line --> arrow');
    expect(toTXT(segs, true).split('\n')[2]).toBe('[1:02:05] Late line --> arrow');
  });
  it('fixes overlapping and zero-length cues and drops empty ones', () => {
    const out = normalizeCues([
      { start: 0, end: 5, text: 'a' },
      { start: 2, end: 2, text: 'b' },
      { start: 9, end: 9, text: '   ' },
    ]);
    expect(out).toEqual([
      { start: 0, end: 2, text: 'a' },
      { start: 2, end: 2.5, text: 'b' },
    ]);
  });
  it('handles an empty transcript', () => {
    expect(toSRT([])).toBe('');
    expect(toVTT([])).toBe('WEBVTT\n\n');
  });
});

it('uses a finite cue duration when a transcript end is missing', () => {
  const incomplete = [{ start: 12, end: Number.NaN, text: 'Closing words' }];
  expect(toSRT(incomplete)).toContain('00:00:12,000 --> 00:00:12,500');
  expect(toVTT(incomplete)).toContain('00:00:12.000 --> 00:00:12.500');
});
