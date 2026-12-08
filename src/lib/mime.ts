/** Picks the best MediaRecorder container/codec the browser supports. */

export interface MimeChoice {
  /** Full type to pass to MediaRecorder, e.g. "video/webm;codecs=vp9,opus". */
  mime: string;
  /** File extension without the dot. */
  ext: 'mp4' | 'webm';
  label: string;
}

/** Preference order: MP4/H.264 plays everywhere, then VP9, then VP8; always with Opus/AAC audio when possible. */
export const MIME_CANDIDATES: MimeChoice[] = [
  { mime: 'video/mp4;codecs=avc1.640028,mp4a.40.2', ext: 'mp4', label: 'MP4 (H.264)' },
  { mime: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', ext: 'mp4', label: 'MP4 (H.264)' },
  { mime: 'video/mp4;codecs=avc1,mp4a.40.2', ext: 'mp4', label: 'MP4 (H.264)' },
  { mime: 'video/mp4', ext: 'mp4', label: 'MP4' },
  { mime: 'video/webm;codecs=vp9,opus', ext: 'webm', label: 'WebM (VP9)' },
  { mime: 'video/webm;codecs=vp8,opus', ext: 'webm', label: 'WebM (VP8)' },
  { mime: 'video/webm;codecs=vp9', ext: 'webm', label: 'WebM (VP9)' },
  { mime: 'video/webm;codecs=vp8', ext: 'webm', label: 'WebM (VP8)' },
  { mime: 'video/webm', ext: 'webm', label: 'WebM' },
];

/** Returns the first supported candidate, or undefined when MediaRecorder cannot record video at all. */
export function pickMime(isSupported: (mime: string) => boolean, candidates = MIME_CANDIDATES): MimeChoice | undefined {
  for (const c of candidates) {
    try {
      if (isSupported(c.mime)) return c;
    } catch {
      /* some browsers throw on odd strings */
    }
  }
  return undefined;
}

/** File extension for a stored mime type. */
export function extensionFor(mime: string): 'mp4' | 'webm' {
  return /mp4/i.test(mime) ? 'mp4' : 'webm';
}

/** Strips codec parameters: "video/webm;codecs=vp9" -> "video/webm". */
export function baseMime(mime: string): string {
  return mime.split(';')[0].trim().toLowerCase();
}

/** Webm written by MediaRecorder has no duration header; players report Infinity until fixed. */
export function needsDurationFix(mime: string): boolean {
  return baseMime(mime) === 'video/webm';
}
