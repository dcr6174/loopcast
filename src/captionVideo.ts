import { activeSegmentIndex } from './lib/search';
import type { Segment } from './lib/subtitles';

/** Render subtitle pixels into an export so players without subtitle support show them too. */
export function captionVideo(video: HTMLVideoElement, cues: Segment[]) {
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const ctx = canvas.getContext('2d', { alpha: false })!;
  const font = Math.max(12, Math.round(Math.min(canvas.height * .051, canvas.width * .062)));
  const line = font * 1.3;
  ctx.font = `600 ${font}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  let current = -2;
  let lines: string[] = [];
  const draw = () => {
    if (video.readyState < 2) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const idx = activeSegmentIndex(cues, video.currentTime);
    if (idx < 0 || video.currentTime >= cues[idx].end) return;
    if (current !== idx) {
      current = idx;
      lines = [];
      let text = '';
      for (const word of cues[idx].text.split(/\s+/)) {
        const next = text ? `${text} ${word}` : word;
        if (text && ctx.measureText(next).width > canvas.width * .84) { lines.push(text); text = word; }
        else text = next;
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
  draw();
  const stream = canvas.captureStream(30);
  const timer = window.setInterval(draw, 1000 / 30);
  return { track: stream.getVideoTracks()[0], close: () => { clearInterval(timer); stream.getTracks().forEach(t => t.stop()); } };
}
