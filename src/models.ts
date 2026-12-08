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

const KOYAL_MODELS: Partial<Record<CaptionLanguage, { revision: string; bytes: number }>> = {
  te: { revision: '0b92030b0a224cbdbfc55991cbe2be50eb1a7e67', bytes: 200_961_881 },
  hi: { revision: '7430294230d0eb468efaba028bf410226a8c5ca4', bytes: 200_962_296 },
  kn: { revision: '6ec535ac40b50f7046f17fa1f5eea32360acdefd', bytes: 200_962_365 },
  ml: { revision: 'ed18dec018d95dd099ce22dbd6e951dd1e28bf55', bytes: 200_962_636 },
};

export function koyalModel(language: CaptionLanguage) {
  const model = KOYAL_MODELS[language];
  return model && { ...model, id: `adalat-ai/koyal-${language}-120m-1.0-onnx`, name: CAPTION_LANGUAGES[language].split(' · ')[0] };
}

export function speechModel(language: CaptionLanguage, quality: CaptionQuality) {
  const english = language.split('-')[0] === 'en';
  const koyal = koyalModel(language);
  if (koyal) return { id: koyal.id, generation: {} };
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
