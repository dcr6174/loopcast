import { describe, expect, it } from 'vitest';
import { clampRange, isFullRange, moveEnd, moveStart, rangeLength, snap, timeToPercent, trimEncodeSeconds, xToTime } from '../src/lib/trim';

describe('trim maths', () => {
  it('clamps into the duration and orders the handles', () => {
    expect(clampRange({ start: -5, end: 99 }, 10)).toEqual({ start: 0, end: 10 });
    expect(clampRange({ start: 8, end: 2 }, 10)).toEqual({ start: 2, end: 8 });
  });
  it('keeps a minimum length', () => {
    expect(clampRange({ start: 3, end: 3 }, 10)).toEqual({ start: 3, end: 3.5 });
    expect(clampRange({ start: 10, end: 10 }, 10)).toEqual({ start: 9.5, end: 10 });
    expect(clampRange({ start: 0, end: 0 }, 0.2)).toEqual({ start: 0, end: 0.2 });
  });
  it('moves handles without crossing', () => {
    const r = { start: 2, end: 6 };
    expect(moveStart(r, 9, 10)).toEqual({ start: 5.5, end: 6 });
    expect(moveStart(r, -1, 10)).toEqual({ start: 0, end: 6 });
    expect(moveEnd(r, 1, 10)).toEqual({ start: 2, end: 2.5 });
    expect(moveEnd(r, 50, 10)).toEqual({ start: 2, end: 10 });
  });
  it('measures', () => {
    expect(rangeLength({ start: 1, end: 4.5 })).toBe(3.5);
    expect(isFullRange({ start: 0, end: 10 }, 10)).toBe(true);
    expect(isFullRange({ start: 1, end: 10 }, 10)).toBe(false);
    expect(trimEncodeSeconds({ start: 0, end: 10 }, 2)).toBe(5);
  });
  it('converts pointer positions and percentages', () => {
    expect(xToTime(50, 200, 40)).toBe(10);
    expect(xToTime(-10, 200, 40)).toBe(0);
    expect(xToTime(500, 200, 40)).toBe(40);
    expect(xToTime(5, 0, 40)).toBe(0);
    expect(timeToPercent(5, 20)).toBe(25);
    expect(timeToPercent(5, 0)).toBe(0);
  });
  it('snaps', () => {
    expect(snap(1.234)).toBeCloseTo(1.2);
    expect(snap(1.26, 0.5)).toBe(1.5);
  });
});
