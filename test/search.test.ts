import { describe, expect, it } from 'vitest';
import { activeSegmentIndex, highlightParts, searchSegments } from '../src/lib/search';

const segs = [
  { start: 0, end: 2, text: 'Welcome to the demo' },
  { start: 2, end: 5, text: 'The café is open. The end' },
  { start: 20, end: 22, text: 'Goodbye' },
];

describe('activeSegmentIndex', () => {
  it('finds the segment being spoken', () => {
    expect(activeSegmentIndex(segs, 0)).toBe(0);
    expect(activeSegmentIndex(segs, 1.9)).toBe(0);
    expect(activeSegmentIndex(segs, 2)).toBe(1);
    expect(activeSegmentIndex(segs, 20.5)).toBe(2);
  });
  it('is empty before the first line and after a long gap', () => {
    expect(activeSegmentIndex([{ start: 3, end: 4, text: 'x' }], 1)).toBe(-1);
    expect(activeSegmentIndex(segs, 10)).toBe(-1);
    expect(activeSegmentIndex([], 1)).toBe(-1);
  });
});

describe('searchSegments', () => {
  it('matches case- and accent-insensitively with ranges', () => {
    const hits = searchSegments(segs, 'CAFE');
    expect(hits).toEqual([{ index: 1, ranges: [[4, 8]] }]);
  });
  it('finds several matches per segment', () => {
    const hits = searchSegments(segs, 'the');
    expect(hits.map((h) => h.index)).toEqual([0, 1]);
    expect(hits[1].ranges.length).toBe(2);
  });
  it('returns nothing for an empty query', () => {
    expect(searchSegments(segs, '  ')).toEqual([]);
    expect(searchSegments(segs, 'zzz')).toEqual([]);
  });
  it('splits text for highlighting', () => {
    expect(highlightParts('abcdef', [[1, 3]])).toEqual([
      { text: 'a', hit: false },
      { text: 'bc', hit: true },
      { text: 'def', hit: false },
    ]);
  });
});
