/** Transcript segments and subtitle/text export. */

export interface Segment {
  start: number;
  end: number;
  text: string;
}

function pad(n: number, w: number): string {
  return String(n).padStart(w, '0');
}

/** "00:01:02,345" (SRT) or "00:01:02.345" (VTT). */
export function formatTimestamp(seconds: number, sep: ',' | '.' = ','): string {
  const ms = Math.max(0, Math.round((Number.isFinite(seconds) ? seconds : 0) * 1000));
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  return `${pad(h, 2)}:${pad(m, 2)}:${pad(s, 2)}${sep}${pad(ms % 1000, 3)}`;
}

/** Short stamp for the UI: "1:05" or "1:02:05". */
export function shortStamp(seconds: number): string {
  const t = Math.max(0, Math.floor(seconds));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = t % 60;
  return h ? `${h}:${pad(m, 2)}:${pad(s, 2)}` : `${m}:${pad(s, 2)}`;
}

/** Makes every cue end after it starts and before the next one starts (when they would overlap). */
export function normalizeCues(segments: Segment[], minLen = 0.5): Segment[] {
  const out: Segment[] = [];
  const sorted = segments.filter((s) => s.text.trim()).sort((a, b) => a.start - b.start);
  for (let i = 0; i < sorted.length; i++) {
    const s = sorted[i];
    const fallback = s.start + minLen;
    let end = Number.isFinite(s.end) ? Math.max(s.end, fallback) : fallback;
    const next = sorted[i + 1];
    if (next && end > next.start && next.start > s.start) end = next.start;
    out.push({ start: s.start, end, text: s.text.trim().replace(/\s+/g, ' ') });
  }
  return out;
}

export function toSRT(segments: Segment[]): string {
  return (
    normalizeCues(segments)
      .map((s, i) => `${i + 1}\n${formatTimestamp(s.start, ',')} --> ${formatTimestamp(s.end, ',')}\n${s.text}\n`)
      .join('\n')
  );
}

export function toVTT(segments: Segment[]): string {
  const cues = normalizeCues(segments)
    .map((s) => `${formatTimestamp(s.start, '.')} --> ${formatTimestamp(s.end, '.')}\n${s.text.replace(/-->/g, '->')}\n`)
    .join('\n');
  return `WEBVTT\n\n${cues}`;
}

/** Plain text. With `timestamps` each line starts with [m:ss]. */
export function toTXT(segments: Segment[], timestamps = false): string {
  return normalizeCues(segments)
    .map((s) => (timestamps ? `[${shortStamp(s.start)}] ${s.text}` : s.text))
    .join('\n');
}

/** Keep only the portion of each cue inside a trimmed copy, on its new timeline. */
export function trimCues(segments: Segment[], start: number, end: number): Segment[] {
  return segments.filter(s => s.end > start && s.start < end).map(s => ({
    start: Math.max(start, s.start) - start, end: Math.min(end, s.end) - start, text: s.text,
  }));
}
