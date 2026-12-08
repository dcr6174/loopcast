import type { Segment } from './subtitles';

export function wordCues(words: Segment[]): Segment[] {
  const cues: Segment[] = [];
  let line: Segment | undefined;
  for (const word of words) {
    if (!line || word.start - line.end > 0.65 || word.end - line.start > 4 ||
        line.text.length + word.text.length > 72 || /[.!?।]$/u.test(line.text)) {
      line = { ...word };
      cues.push(line);
    } else {
      line.text += ' ' + word.text;
      line.end = word.end;
    }
  }
  return cues;
}
