/** Compositor layout maths: output size, fitting the screen, and the camera bubble. */

export type QualityId = 'smooth' | 'sharp' | 'source';
export type BubbleSize = 'S' | 'M' | 'L';
export type BubbleShape = 'circle' | 'rounded';
export type Corner = 'tl' | 'tr' | 'bl' | 'br';

export interface Quality {
  id: QualityId;
  label: string;
  hint: string;
  /** Max output height in px; undefined = native. */
  height?: number;
  fps: number;
}

export const QUALITIES: Quality[] = [
  { id: 'smooth', label: 'Smooth', hint: '720p, 30 fps. Small files.', height: 720, fps: 30 },
  { id: 'sharp', label: 'Sharp', hint: '1080p, 30 fps. Crisp text.', height: 1080, fps: 30 },
  { id: 'source', label: 'Source', hint: 'Native size. Largest files.', fps: 30 },
];

export function qualityById(id: string): Quality {
  return QUALITIES.find((q) => q.id === id) ?? QUALITIES[0];
}

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

export interface Size {
  w: number;
  h: number;
}

/**
 * Output canvas size for a source size and quality. Never upscales. Keeps the source aspect ratio
 * and returns even numbers (encoders need them). Falls back to 16:9 when the source size is unknown.
 */
export function outputSize(src: Size | undefined, q: Quality): Size {
  const s = src && src.w > 0 && src.h > 0 ? src : { w: 1920, h: 1080 };
  let scale = 1;
  if (q.height && s.h > q.height) scale = q.height / s.h;
  // Hard cap so "source" on a 8K display does not melt the encoder.
  const maxW = 3840;
  if (s.w * scale > maxW) scale = maxW / s.w;
  return { w: even(s.w * scale), h: even(s.h * scale) };
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Largest rect with the source aspect ratio that fits inside the canvas, centred (letterbox). */
export function fitRect(src: Size, canvas: Size): Rect {
  if (src.w <= 0 || src.h <= 0) return { x: 0, y: 0, w: canvas.w, h: canvas.h };
  const scale = Math.min(canvas.w / src.w, canvas.h / src.h);
  const w = src.w * scale;
  const h = src.h * scale;
  return { x: (canvas.w - w) / 2, y: (canvas.h - h) / 2, w, h };
}

/** Rect that covers the target fully with the source aspect ratio (crop), as a source crop rect. */
export function coverCrop(src: Size, target: Size): Rect {
  if (src.w <= 0 || src.h <= 0) return { x: 0, y: 0, w: src.w, h: src.h };
  const srcAspect = src.w / src.h;
  const tAspect = target.w / target.h;
  if (srcAspect > tAspect) {
    const w = src.h * tAspect;
    return { x: (src.w - w) / 2, y: 0, w, h: src.h };
  }
  const h = src.w / tAspect;
  return { x: 0, y: (src.h - h) / 2, w: src.w, h };
}

/** Bubble diameter as a fraction of the canvas height. */
export const BUBBLE_FRACTION: Record<BubbleSize, number> = { S: 0.16, M: 0.24, L: 0.34 };

export interface BubbleConfig {
  size: BubbleSize;
  shape: BubbleShape;
  mirror: boolean;
  /** Corner preset, or "custom" with pos. */
  corner: Corner | 'custom';
  /** Normalised centre position (0..1 of the canvas) for "custom". */
  pos: { x: number; y: number };
}

export const DEFAULT_BUBBLE: BubbleConfig = { size: 'M', shape: 'circle', mirror: true, corner: 'br', pos: { x: 0.85, y: 0.8 } };

export const BUBBLE_MARGIN = 0.03; // fraction of the canvas height

/** Bubble rectangle in canvas pixels. Circle is a square (the caller clips); rounded is 4:3. */
export function bubbleRect(cfg: BubbleConfig, canvas: Size): Rect {
  const aspect = cfg.shape === 'circle' ? 1 : 4 / 3;
  const d = Math.min(Math.round(canvas.h * BUBBLE_FRACTION[cfg.size]), Math.floor(canvas.w / aspect));
  const w = cfg.shape === 'circle' ? d : Math.round(d * (4 / 3));
  const h = d;
  const m = Math.round(canvas.h * BUBBLE_MARGIN);
  let x: number;
  let y: number;
  switch (cfg.corner) {
    case 'tl':
      x = m; y = m; break;
    case 'tr':
      x = canvas.w - w - m; y = m; break;
    case 'bl':
      x = m; y = canvas.h - h - m; break;
    case 'br':
      x = canvas.w - w - m; y = canvas.h - h - m; break;
    default:
      x = cfg.pos.x * canvas.w - w / 2;
      y = cfg.pos.y * canvas.h - h / 2;
  }
  x = Math.min(Math.max(0, x), Math.max(0, canvas.w - w));
  y = Math.min(Math.max(0, y), Math.max(0, canvas.h - h));
  return { x: Math.round(x), y: Math.round(y), w, h };
}

/** Converts a dragged centre point (in px inside the stage) to a normalised, clamped centre. */
export function dragToPos(px: { x: number; y: number }, stage: Size, cfg: BubbleConfig): { x: number; y: number } {
  const r = bubbleRect({ ...cfg, corner: 'custom', pos: { x: 0.5, y: 0.5 } }, stage);
  const halfW = r.w / 2 / stage.w;
  const halfH = r.h / 2 / stage.h;
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
  return {
    x: clamp(px.x / stage.w, halfW, 1 - halfW),
    y: clamp(px.y / stage.h, halfH, 1 - halfH),
  };
}

/** Nearest corner for a normalised centre (used for "snap to corner"). */
export function nearestCorner(pos: { x: number; y: number }): Corner {
  return `${pos.y < 0.5 ? 't' : 'b'}${pos.x < 0.5 ? 'l' : 'r'}` as Corner;
}
