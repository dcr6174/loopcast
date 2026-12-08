import { captionLanguage, type CaptionLanguage, type CaptionQuality } from './models';
import type { BubbleConfig, QualityId } from './lib/layout';
import { DEFAULT_BUBBLE } from './lib/layout';

export interface Prefs {
  quality: QualityId;
  fps60: boolean;
  syncMs: number;
  countdown: boolean;
  systemAudio: boolean;
  mic: boolean;
  micId: string;
  camera: boolean;
  cameraId: string;
  bubble: BubbleConfig;
  floatingBar: boolean;
  captions: boolean;
  autoCaptions: boolean;
  captionLanguage: CaptionLanguage;
  captionQuality: CaptionQuality;
}

export const DEFAULT_PREFS: Prefs = {
  quality: 'smooth',
  fps60: false,
  syncMs: 0,
  countdown: true,
  systemAudio: true,
  mic: false,
  micId: '',
  camera: false,
  cameraId: '',
  bubble: DEFAULT_BUBBLE,
  floatingBar: true,
  captions: true,
  autoCaptions: false,
  captionLanguage: 'en',
  captionQuality: 'small',
};

const KEY = 'loopcast.prefs.v1';

export function loadPrefs(): Prefs {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    const parsed = JSON.parse(raw) as Partial<Prefs>;
    return { ...DEFAULT_PREFS, ...parsed, captionLanguage: captionLanguage(parsed.captionLanguage), captionQuality: parsed.captionQuality === 'base' ? 'base' : 'small', bubble: { ...DEFAULT_BUBBLE, ...(parsed.bubble ?? {}) } };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function savePrefs(p: Prefs): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* private mode: preferences just will not persist */
  }
}

export function clearPrefs(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}
