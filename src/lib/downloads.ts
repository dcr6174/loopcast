/** Describes the choices in the Download menu. Pure, so the rules are testable. */
import { wavSize } from './wav';

export type DownloadKind =
  | 'video-original'
  | 'video-screen'
  | 'video-captioned'
  | 'video-screen-captioned'
  | 'video-convert'
  | 'audio-wav'
  | 'audio-encoded'
  | 'transcript-srt'
  | 'transcript-vtt'
  | 'transcript-txt'
  | 'trimmed';

export interface DownloadItem {
  kind: DownloadKind;
  group: 'Video' | 'Subtitled video' | 'Audio only' | 'Transcript' | 'Trim';
  label: string;
  /** File type shown next to the label, e.g. "WAV". */
  type: string;
  /** Estimated size in bytes, or undefined when unknown. */
  size?: number;
  /** True when the file is produced by re-encoding in real time. */
  slow?: boolean;
  disabled?: boolean;
  reason?: string;
  /** Extra parameter: target mime for conversions. */
  mime?: string;
  ext?: string;
}

export interface DownloadContext {
  duration: number;
  size: number;
  /** Stored mime of the original, e.g. "video/webm;codecs=vp9,opus". */
  mime: string;
  hasAudio: boolean;
  hasCamera?: boolean;
  screenBytes?: number;
  hasTranscript: boolean;
  transcriptBytes?: { srt: number; vtt: number; txt: number };
  /** Selected trim range length in seconds, when a trim is set (player only). */
  trimSeconds?: number;
  /** Capability probes (browser dependent). */
  canMp4: boolean;
  canWebm: boolean;
  audioMime?: { mime: string; ext: 'm4a' | 'webm'; label: string };
}

const isMp4 = (mime: string) => /mp4/i.test(mime);

/** Rough output rate for encoded audio (128 kbps). */
export const ENCODED_AUDIO_BPS = 128_000;

export function buildDownloadItems(c: DownloadContext): DownloadItem[] {
  const items: DownloadItem[] = [];
  const origExt = isMp4(c.mime) ? 'mp4' : 'webm';
  items.push({ kind: 'video-original', group: 'Video', label: c.hasCamera ? 'With camera bubble' : 'Original video', type: origExt.toUpperCase(), size: c.size, ext: origExt });
  if (c.screenBytes) items.push({ kind: 'video-screen', group: 'Video', label: 'Without camera bubble', type: origExt.toUpperCase(), size: c.screenBytes, ext: origExt });
  const other = origExt === 'mp4' ? 'webm' : 'mp4';
  const canOther = other === 'mp4' ? c.canMp4 : c.canWebm;
  if (canOther) {
    items.push({
      kind: 'video-convert',
      group: 'Video',
      label: `Convert to ${other.toUpperCase()}`,
      type: other.toUpperCase(),
      size: c.size,
      slow: true,
      ext: other,
      mime: other === 'mp4' ? 'video/mp4' : 'video/webm',
    });
  }
  if (c.hasTranscript) {
    items.push({ kind: 'video-captioned', group: 'Subtitled video', label: c.hasCamera ? 'With camera and subtitles' : 'Video with subtitles', type: origExt.toUpperCase(), slow: true, ext: origExt });
    if (c.screenBytes) items.push({ kind: 'video-screen-captioned', group: 'Subtitled video', label: 'Subtitles without camera', type: origExt.toUpperCase(), slow: true, ext: origExt });
  }
  const noAudio = !c.hasAudio;
  const reason = 'No audio was recorded';
  items.push({
    kind: 'audio-wav',
    group: 'Audio only',
    label: 'Audio, uncompressed',
    type: 'WAV',
    size: wavSize(Math.round(c.duration * 48_000)),
    disabled: noAudio,
    reason: noAudio ? reason : undefined,
    ext: 'wav',
  });
  if (c.audioMime) {
    items.push({
      kind: 'audio-encoded',
      group: 'Audio only',
      label: 'Audio, compressed',
      type: c.audioMime.label,
      size: Math.round((c.duration * ENCODED_AUDIO_BPS) / 8),
      slow: true,
      disabled: noAudio,
      reason: noAudio ? reason : undefined,
      mime: c.audioMime.mime,
      ext: c.audioMime.ext,
    });
  }
  if (c.hasTranscript) {
    const t = c.transcriptBytes;
    items.push({ kind: 'transcript-srt', group: 'Transcript', label: 'Subtitles', type: 'SRT', size: t?.srt, ext: 'srt' });
    items.push({ kind: 'transcript-vtt', group: 'Transcript', label: 'Web subtitles', type: 'VTT', size: t?.vtt, ext: 'vtt' });
    items.push({ kind: 'transcript-txt', group: 'Transcript', label: 'Plain text', type: 'TXT', size: t?.txt, ext: 'txt' });
  }
  if (c.trimSeconds && c.trimSeconds > 0 && c.trimSeconds < c.duration - 0.05) {
    items.push({
      kind: 'trimmed',
      group: 'Trim',
      label: 'Trimmed copy',
      type: origExt.toUpperCase(),
      size: c.duration > 0 ? Math.round((c.size * c.trimSeconds) / c.duration) : undefined,
      slow: true,
      ext: origExt,
    });
  }
  return items;
}

/** Items grouped in display order. */
export function groupItems(items: DownloadItem[]): { group: string; items: DownloadItem[] }[] {
  const out: { group: string; items: DownloadItem[] }[] = [];
  for (const it of items) {
    let g = out.find((x) => x.group === it.group);
    if (!g) out.push((g = { group: it.group, items: [] }));
    g.items.push(it);
  }
  return out;
}
