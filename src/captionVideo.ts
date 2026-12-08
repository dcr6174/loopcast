import { activeSegmentIndex } from './lib/search';
import type { Segment } from './lib/subtitles';

export async function captionPainter(canvas: HTMLCanvasElement, cues: Segment[]) {
  const ctx = canvas.getContext('2d', { alpha: false })!;
  const font = Math.max(12, Math.round(Math.min(canvas.height * .051, canvas.width * .062)));
  const line = font * 1.3;
  if (cues.some(cue => /\p{Script=Telugu}/u.test(cue.text))) {
    await document.fonts.load('400 16px "Loopcast Telugu"', 'తెలుగు');
  }
  ctx.font = `600 ${font}px "Loopcast Telugu", sans-serif`;
  const words = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'word' }) : undefined;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  let current = -2;
  let lines: string[] = [];
  return (time: number) => {
    const idx = activeSegmentIndex(cues, time);
    if (idx < 0 || time >= cues[idx].end) return;
    if (current !== idx) {
      current = idx;
      lines = [];
      let text = '';
      const cue = cues[idx].text;
      // A word segmenter also finds wrapping opportunities in Japanese and Chinese.
      const tokens = words ? Array.from(words.segment(cue), part => part.segment) : cue.split(/(\s+)/u);
      for (const token of tokens) {
        if (text.trim() && ctx.measureText(text + token).width > canvas.width * .84) {
          lines.push(text.trimEnd());
          text = token.trimStart();
        } else text += token;
      }
      if (text) lines.push(text);
    }
    const y = Math.max(0, canvas.height * .93 - lines.length * line);
    lines.forEach((text, i) => {
      const w = Math.min(ctx.measureText(text).width + font, canvas.width * .94);
      ctx.fillStyle = 'rgba(12,12,14,.85)';
      ctx.fillRect((canvas.width - w) / 2, y + i * line, w, line + 1);
      ctx.fillStyle = '#fff';
      ctx.fillText(text, canvas.width / 2, y + (i + .5) * line, canvas.width * .87);
    });
  };
}

export async function captionVideo(video: HTMLVideoElement, cues: Segment[]) {
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const ctx = canvas.getContext('2d', { alpha: false })!;
  const paint = await captionPainter(canvas, cues);
  const draw = (time: number) => {
    if (video.readyState < 2) return;
    ctx.drawImage(video, 0, 0);
    paint(time);
  };
  draw(video.currentTime);
  const stream = canvas.captureStream(30);
  let frame: number | undefined;
  let timer: number | undefined;
  if (typeof video.requestVideoFrameCallback === 'function') {
    const presented: VideoFrameRequestCallback = (_, info) => {
      draw(info.mediaTime);
      frame = video.requestVideoFrameCallback(presented);
    };
    frame = video.requestVideoFrameCallback(presented);
  } else timer = window.setInterval(() => draw(video.currentTime), 1000 / 30);
  return { track: stream.getVideoTracks()[0], close: () => {
    if (frame !== undefined) video.cancelVideoFrameCallback(frame);
    clearInterval(timer);
    stream.getTracks().forEach(t => t.stop());
  } };
}
