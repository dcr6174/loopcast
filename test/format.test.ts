import { describe, expect, it } from 'vitest';
import { defaultTitle, formatDate, formatDuration, formatPrecise, formatSize, safeFileName } from '../src/lib/format';

describe('formatDuration', () => {
  it('formats minutes and hours', () => {
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(5.9)).toBe('0:05');
    expect(formatDuration(65)).toBe('1:05');
    expect(formatDuration(3725)).toBe('1:02:05');
  });
  it('is safe for bad input', () => {
    expect(formatDuration(NaN)).toBe('0:00');
    expect(formatDuration(Infinity)).toBe('0:00');
    expect(formatDuration(-4)).toBe('0:00');
  });
  it('formats tenths', () => {
    expect(formatPrecise(4.37)).toBe('0:04.3');
  });
});

describe('formatSize', () => {
  it('uses 1024 steps', () => {
    expect(formatSize(0)).toBe('0 B');
    expect(formatSize(512)).toBe('512 B');
    expect(formatSize(1536)).toBe('1.5 KB');
    expect(formatSize(5 * 1024 * 1024)).toBe('5.0 MB');
    expect(formatSize(250 * 1024 * 1024)).toBe('250 MB');
    expect(formatSize(3 * 1024 ** 3)).toBe('3.0 GB');
    expect(formatSize(-1)).toBe('0 B');
  });
});

describe('formatDate', () => {
  const now = new Date(2026, 11, 8, 15, 0).getTime();
  it('says today and yesterday', () => {
    expect(formatDate(new Date(2026, 11, 8, 9, 5).getTime(), now, 'en-GB')).toBe('Today, 09:05');
    expect(formatDate(new Date(2026, 11, 7, 23, 59).getTime(), now, 'en-GB')).toMatch(/^Yesterday, /);
  });
  it('uses a date for older items', () => {
    expect(formatDate(new Date(2026, 2, 12, 9, 5).getTime(), now, 'en-GB')).toBe('12 Mar 2026');
  });
  it('builds a default title', () => {
    expect(defaultTitle(new Date(2026, 11, 8, 14, 5).getTime(), 'en-GB')).toBe('Recording 8 Dec 2026, 14:05');
  });
});

describe('safeFileName', () => {
  it('removes unsafe characters', () => {
    expect(safeFileName('a/b:c*?.mp4')).toBe('abc.mp4');
    expect(safeFileName('   ')).toBe('recording');
    expect(safeFileName('..hidden')).toBe('hidden');
    expect(safeFileName('x'.repeat(200)).length).toBe(80);
  });
});
