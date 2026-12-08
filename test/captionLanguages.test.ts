import { wordCues } from '../src/lib/timedWords';
import { describe, expect, it } from 'vitest';
import { CAPTION_LANGUAGES, captionLanguage, speechModel, type CaptionLanguage } from '../src/models';
import { toSRT, toVTT, trimCues } from '../src/lib/subtitles';

describe('subtitle languages', () => {
  it('uses the English-only recognizer for all three regional English labels', () => {
    for (const locale of ['en-IN', 'en-US', 'en-GB'] as const) {
      expect(speechModel(locale, 'small')).toEqual({ id: 'onnx-community/whisper-small.en', generation: {} });
    }
  });

  it('requests same-language transcription for every multilingual option', () => {
    for (const code of Object.keys(CAPTION_LANGUAGES) as CaptionLanguage[]) {
      if (code.startsWith('en') || ['te', 'hi', 'kn', 'ml'].includes(code)) continue;
      expect(speechModel(code, 'base')).toEqual({
        id: 'onnx-community/whisper-base', generation: { language: code, task: 'transcribe' },
      });
    }
  });

  it('opens legacy records in English and retains native text when trimming and exporting', () => {
    expect(captionLanguage(undefined)).toBe('en');
    expect(captionLanguage('__proto__')).toBe('en');
    expect(captionLanguage('te')).toBe('te');
    for (const code of ['te', 'hi', 'kn', 'ml'] as const) {
      expect(speechModel(code, 'small').id).toBe(`adalat-ai/koyal-${code}-120m-1.0-onnx`);
    }
    const text = 'మీ అందరికీ నమస్కారం.';
    const cues = trimCues([{ start: 0.5, end: 3, text }], 1, 2);
    expect(toSRT(cues)).toContain('00:00:00,000 --> 00:00:01,000\n' + text);
    expect(toVTT(cues)).toContain(text);
  });
});


it('places Telugu words on separate cues after a pause and sentence end', () => {
  expect(wordCues([
    { start: 1, end: 1.3, text: 'మీకు' }, { start: 1.36, end: 1.8, text: 'నమస్కారం.' },
    { start: 2, end: 2.2, text: 'వినండి' }, { start: 4, end: 4.3, text: 'సరే' },
  ])).toEqual([
    { start: 1, end: 1.8, text: 'మీకు నమస్కారం.' },
    { start: 2, end: 2.2, text: 'వినండి' }, { start: 4, end: 4.3, text: 'సరే' },
  ]);
});
