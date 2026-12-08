import type { Segment } from './subtitles';

/** Index of the segment being spoken at time t, or -1. Uses the last segment that has started. */
export function activeSegmentIndex(segments: Segment[], t: number): number {
  let lo = 0;
  let hi = segments.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (segments[mid].start <= t) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  if (found < 0) return -1;
  // Hide the caption once it has been over for a while (gaps in speech).
  return t <= segments[found].end + 1.5 ? found : -1;
}

export interface SearchHit {
  index: number;
  /** Ranges [from, to) of matches inside the segment text. */
  ranges: [number, number][];
}

/** Case-insensitive, accent-insensitive substring search over segments. */
export function searchSegments(segments: Segment[], query: string): SearchHit[] {
  const q = fold(query.trim());
  if (!q) return [];
  const hits: SearchHit[] = [];
  segments.forEach((s, index) => {
    const text = fold(s.text);
    const ranges: [number, number][] = [];
    let from = 0;
    for (;;) {
      const at = text.indexOf(q, from);
      if (at < 0) break;
      ranges.push([at, at + q.length]);
      from = at + Math.max(1, q.length);
    }
    if (ranges.length) hits.push({ index, ranges });
  });
  return hits;
}

/** Lowercases and strips accents while keeping string length stable (so ranges map back). */
function fold(s: string): string {
  let out = '';
  for (const ch of s) {
    const f = ch.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    out += f.length === ch.length ? f : ch.toLowerCase();
  }
  return out;
}

/** Splits text into plain and highlighted parts for rendering. */
export function highlightParts(text: string, ranges: [number, number][]): { text: string; hit: boolean }[] {
  const parts: { text: string; hit: boolean }[] = [];
  let pos = 0;
  for (const [a, b] of ranges) {
    if (a > pos) parts.push({ text: text.slice(pos, a), hit: false });
    parts.push({ text: text.slice(a, b), hit: true });
    pos = b;
  }
  if (pos < text.length) parts.push({ text: text.slice(pos), hit: false });
  return parts;
}
