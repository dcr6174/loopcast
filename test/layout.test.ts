import { describe, expect, it } from 'vitest';
import {
  bubbleRect,
  coverCrop,
  DEFAULT_BUBBLE,
  dragToPos,
  fitRect,
  nearestCorner,
  outputSize,
  qualityById,
  QUALITIES,
} from '../src/lib/layout';

describe('outputSize', () => {
  it('scales down to the preset height and keeps aspect', () => {
    expect(outputSize({ w: 2560, h: 1440 }, qualityById('smooth'))).toEqual({ w: 1280, h: 720 });
    expect(outputSize({ w: 3840, h: 2160 }, qualityById('sharp'))).toEqual({ w: 1920, h: 1080 });
  });
  it('never upscales', () => {
    expect(outputSize({ w: 1280, h: 720 }, qualityById('sharp'))).toEqual({ w: 1280, h: 720 });
  });
  it('keeps native size for source, with even numbers and a width cap', () => {
    expect(outputSize({ w: 1921, h: 1081 }, qualityById('source'))).toEqual({ w: 1922, h: 1082 });
    expect(outputSize({ w: 7680, h: 4320 }, qualityById('source')).w).toBe(3840);
  });
  it('falls back to 16:9 when the size is unknown', () => {
    expect(outputSize(undefined, qualityById('smooth'))).toEqual({ w: 1280, h: 720 });
    expect(outputSize({ w: 0, h: 0 }, qualityById('source'))).toEqual({ w: 1920, h: 1080 });
  });
  it('has the three presets', () => {
    expect(QUALITIES.map((q) => q.id)).toEqual(['smooth', 'sharp', 'source']);
    expect(qualityById('nope').id).toBe('smooth');
  });
});

describe('fit and crop', () => {
  it('letterboxes a taller source', () => {
    expect(fitRect({ w: 1000, h: 1000 }, { w: 1600, h: 900 })).toEqual({ x: 350, y: 0, w: 900, h: 900 });
  });
  it('fills when aspect matches', () => {
    expect(fitRect({ w: 800, h: 450 }, { w: 1600, h: 900 })).toEqual({ x: 0, y: 0, w: 1600, h: 900 });
  });
  it('crops a source to cover a target aspect', () => {
    expect(coverCrop({ w: 1280, h: 720 }, { w: 1, h: 1 })).toEqual({ x: 280, y: 0, w: 720, h: 720 });
    expect(coverCrop({ w: 600, h: 800 }, { w: 1, h: 1 })).toEqual({ x: 0, y: 100, w: 600, h: 600 });
  });
});

describe('bubbleRect', () => {
  const canvas = { w: 1920, h: 1080 };
  it('sizes by S/M/L', () => {
    expect(bubbleRect({ ...DEFAULT_BUBBLE, size: 'S' }, canvas).h).toBe(173);
    expect(bubbleRect({ ...DEFAULT_BUBBLE, size: 'M' }, canvas).h).toBe(259);
    expect(bubbleRect({ ...DEFAULT_BUBBLE, size: 'L' }, canvas).h).toBe(367);
  });
  it('makes circles square and rounded shapes 4:3', () => {
    const c = bubbleRect({ ...DEFAULT_BUBBLE, shape: 'circle' }, canvas);
    const r = bubbleRect({ ...DEFAULT_BUBBLE, shape: 'rounded' }, canvas);
    expect(c.w).toBe(c.h);
    expect(r.w).toBe(Math.round(r.h * 4 / 3));
  });
  it('places corners inside the canvas with a margin', () => {
    const br = bubbleRect({ ...DEFAULT_BUBBLE, corner: 'br' }, canvas);
    expect(br.x + br.w).toBe(canvas.w - 32);
    expect(br.y + br.h).toBe(canvas.h - 32);
    const tl = bubbleRect({ ...DEFAULT_BUBBLE, corner: 'tl' }, canvas);
    expect(tl).toMatchObject({ x: 32, y: 32 });
  });
  it('centres a custom position and clamps it', () => {
    const r = bubbleRect({ ...DEFAULT_BUBBLE, corner: 'custom', pos: { x: 0.5, y: 0.5 } }, canvas);
    expect(r.x + r.w / 2).toBeCloseTo(960, -1);
    const off = bubbleRect({ ...DEFAULT_BUBBLE, corner: 'custom', pos: { x: 5, y: -3 } }, canvas);
    expect(off.x + off.w).toBe(canvas.w);
    expect(off.y).toBe(0);
  });
  it('keeps a large rounded bubble inside a narrow portrait capture', () => {
    const portrait = { w: 240, h: 1440 };
    for (const corner of ['tr', 'bl', 'custom'] as const) {
      const r = bubbleRect({ ...DEFAULT_BUBBLE, size: 'L', shape: 'rounded', corner }, portrait);
      expect(r.x).toBeGreaterThanOrEqual(0);
      expect(r.y).toBeGreaterThanOrEqual(0);
      expect(r.x + r.w).toBeLessThanOrEqual(portrait.w);
      expect(r.y + r.h).toBeLessThanOrEqual(portrait.h);
    }
  });
});

describe('dragging', () => {
  const stage = { w: 800, h: 450 };
  it('normalises and clamps to keep the bubble inside', () => {
    const p = dragToPos({ x: 400, y: 225 }, stage, DEFAULT_BUBBLE);
    expect(p).toEqual({ x: 0.5, y: 0.5 });
    const edge = dragToPos({ x: 9999, y: -50 }, stage, DEFAULT_BUBBLE);
    expect(edge.x).toBeLessThan(1);
    expect(edge.x).toBeGreaterThan(0.85);
    expect(edge.y).toBeGreaterThan(0);
    expect(edge.y).toBeLessThan(0.2);
  });
  it('finds the nearest corner', () => {
    expect(nearestCorner({ x: 0.1, y: 0.1 })).toBe('tl');
    expect(nearestCorner({ x: 0.9, y: 0.2 })).toBe('tr');
    expect(nearestCorner({ x: 0.2, y: 0.9 })).toBe('bl');
    expect(nearestCorner({ x: 0.7, y: 0.7 })).toBe('br');
  });
});
