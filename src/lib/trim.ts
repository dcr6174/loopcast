/** Non-destructive trim maths. All times in seconds. */

export const MIN_TRIM = 0.5;

export interface Range {
  start: number;
  end: number;
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** Normalises a range into [0, duration] and enforces a minimum length. */
export function clampRange(r: Range, duration: number, minLen = MIN_TRIM): Range {
  const d = Math.max(0, duration);
  const min = Math.min(minLen, d);
  let start = clamp(Number.isFinite(r.start) ? r.start : 0, 0, d);
  let end = clamp(Number.isFinite(r.end) ? r.end : d, 0, d);
  if (end < start) [start, end] = [end, start];
  if (end - start < min) {
    if (start + min <= d) end = start + min;
    else {
      end = d;
      start = Math.max(0, d - min);
    }
  }
  return { start, end };
}

/** Moves the start handle, never past end - minLen. */
export function moveStart(r: Range, to: number, duration: number, minLen = MIN_TRIM): Range {
  return { start: clamp(to, 0, Math.min(r.end - minLen, duration)), end: r.end };
}

/** Moves the end handle, never before start + minLen. */
export function moveEnd(r: Range, to: number, duration: number, minLen = MIN_TRIM): Range {
  return { start: r.start, end: clamp(to, Math.min(r.start + minLen, duration), duration) };
}

export function rangeLength(r: Range): number {
  return Math.max(0, r.end - r.start);
}

export function isFullRange(r: Range, duration: number, eps = 0.05): boolean {
  return r.start <= eps && r.end >= duration - eps;
}

/** Pointer x position (0..width) to a time. */
export function xToTime(x: number, width: number, duration: number): number {
  if (width <= 0) return 0;
  return clamp(x / width, 0, 1) * duration;
}

/** Time to a 0..100 percentage for CSS. */
export function timeToPercent(t: number, duration: number): number {
  if (duration <= 0) return 0;
  return clamp(t / duration, 0, 1) * 100;
}

/** Snaps to a step (e.g. 0.1 s). */
export function snap(t: number, step = 0.1): number {
  return Math.round(t / step) * step;
}

/** Estimated wall time for re-encoding a range at the given playback rate. */
export function trimEncodeSeconds(r: Range, rate = 1): number {
  return rangeLength(r) / Math.max(0.1, rate);
}
