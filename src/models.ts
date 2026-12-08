export const CAPTION_LANGUAGES = {
  en: 'English', 'en-IN': 'English (India)', 'en-US': 'English (US)', 'en-GB': 'English (UK)',
  te: 'Telugu · తెలుగు', hi: 'Hindi · हिन्दी', ta: 'Tamil · தமிழ்', kn: 'Kannada · ಕನ್ನಡ',
  ml: 'Malayalam · മലയാളം', mr: 'Marathi · मराठी', bn: 'Bengali · বাংলা', gu: 'Gujarati · ગુજરાતી',
  ur: 'Urdu · اردو', es: 'Spanish · Español', fr: 'French · Français', de: 'German · Deutsch',
  pt: 'Portuguese · Português', ar: 'Arabic · العربية', zh: 'Chinese · 中文', ja: 'Japanese · 日本語',
  ko: 'Korean · 한국어', it: 'Italian · Italiano',
} as const;

export type CaptionLanguage = keyof typeof CAPTION_LANGUAGES;
export type CaptionQuality = 'small' | 'base';

export function captionLanguage(value: unknown): CaptionLanguage {
  return typeof value === 'string' && Object.hasOwn(CAPTION_LANGUAGES, value) ? value as CaptionLanguage : 'en';
}

export function speechModel(language: CaptionLanguage, quality: CaptionQuality) {
  const english = language.split('-')[0] === 'en';
  if (language === 'te') return { id: 'adalat-ai/koyal-te-120m-1.0-onnx', generation: {} };
  return {
    id: `onnx-community/whisper-${quality}${english ? '.en' : ''}`,
    // English-only weights have no language or task tokens. Multilingual weights require both.
    generation: english ? {} : { language, task: 'transcribe' as const },
  };
}

export type WorkerRequest = { type: 'transcribe'; quality: CaptionQuality; language: CaptionLanguage; audio: Float32Array };

export type WorkerResponse =
  | { type: 'status'; message: string }
  | { type: 'download'; loaded: number; total: number; file?: string }
  | { type: 'ready'; device: 'webgpu' | 'wasm' }
  | { type: 'chunk'; done: number; total: number; segments: { start: number; end: number; text: string }[] }
  | { type: 'done'; segments: { start: number; end: number; text: string }[] }
  | { type: 'error'; message: string };
