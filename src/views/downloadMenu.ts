// "Download" button + menu, used on library cards and on the player page.
import { chooseMime } from '../capture';
import { getBlob, screenKey, type Meta } from '../db';
import { download, h, toast } from '../dom';
import { icon } from '../icons';
import { buildDownloadItems, groupItems, type DownloadItem } from '../lib/downloads';
import { formatSize, safeFileName } from '../lib/format';
import { pickMime } from '../lib/mime';
import { toSRT, toTXT, toVTT } from '../lib/subtitles';
import { extractWav, pickAudioMime, reencodeRange } from '../media';
import type { Range } from '../lib/trim';

export interface MenuOptions {
  getMeta(): Meta;
  /** Current trim selection (player page only). */
  getTrim?(): Range | undefined;
  variant?: 'primary' | 'secondary' | 'icon';
}

let busy = false;

const canType = (m: string) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m);

function contextFor(meta: Meta, trim?: Range) {
  const tr = meta.transcript?.segments;
  return {
    duration: meta.duration,
    size: meta.size,
    hasCamera: meta.hasCamera,
    screenBytes: meta.screenBytes,
    mime: meta.mime,
    hasAudio: meta.hasAudio,
    hasTranscript: !!tr?.length,
    transcriptBytes: tr ? { srt: new Blob([toSRT(tr)]).size, vtt: new Blob([toVTT(tr)]).size, txt: new Blob([toTXT(tr)]).size } : undefined,
    trimSeconds: trim ? trim.end - trim.start : undefined,
    canMp4: canType('video/mp4;codecs=avc1') || canType('video/mp4'),
    canWebm: canType('video/webm;codecs=vp9,opus') || canType('video/webm'),
    audioMime: pickAudioMime(),
  };
}

async function runItem(item: DownloadItem, meta: Meta, trim?: Range): Promise<void> {
  const base = safeFileName(meta.title);
  const blobOrThrow = async (screen = false) => {
    const b = await getBlob(screen ? screenKey(meta.id) : meta.id);
    if (!b) throw new Error('The recording file is missing from this browser.');
    return b;
  };
  const progress = (label: string) => (f: number) => toast(`${label} ${Math.round(f * 100)}%. Keep this tab open.`, 'info', 60_000);
  const segs = meta.transcript?.segments ?? [];
  switch (item.kind) {
    case 'video-screen':
    case 'video-original':
      download(await blobOrThrow(item.kind === 'video-screen'), `${base}${item.kind === 'video-screen' ? ' (without camera)' : ''}.${item.ext}`);
      toast('Download started.');
      return;
    case 'video-screen-captioned':
    case 'video-captioned': {
      const screen = item.kind === 'video-screen-captioned';
      const source = await blobOrThrow(screen);
      const out = await reencodeRange(source, { start: 0, end: meta.duration, mime: meta.mime, sourceMime: meta.mime, video: true, hasAudio: meta.hasAudio, timingRepaired: meta.timingRepaired, captions: segs, onProgress: progress('Adding subtitles') });
      download(out, `${base} (${screen ? 'without camera, ' : ''}subtitled).${item.ext}`);
      toast('Subtitled video downloaded.');
      return;
    }
    case 'video-convert': {
      const blob = await blobOrThrow();
      const target = pickMime(canType, item.ext === 'mp4' ? [{ mime: 'video/mp4;codecs=avc1', ext: 'mp4', label: 'MP4' }, { mime: 'video/mp4', ext: 'mp4', label: 'MP4' }] : [{ mime: 'video/webm;codecs=vp9,opus', ext: 'webm', label: 'WebM' }, { mime: 'video/webm', ext: 'webm', label: 'WebM' }]);
      if (!target) throw new Error('This browser cannot make that format.');
      const out = await reencodeRange(blob, { start: 0, end: meta.duration, mime: target.mime, video: true, hasAudio: meta.hasAudio, timingRepaired: meta.timingRepaired, sourceMime: meta.mime, onProgress: progress('Converting') });
      download(out, `${base}.${item.ext}`);
      toast('Converted and downloaded.');
      return;
    }
    case 'audio-wav':
      toast('Extracting audio on this device…', 'info', 60_000);
      download(await extractWav(await blobOrThrow()), `${base}.wav`);
      toast('Audio downloaded.');
      return;
    case 'audio-encoded': {
      const out = await reencodeRange(await blobOrThrow(), { start: 0, end: meta.duration, mime: item.mime!, video: false, hasAudio: true, sourceMime: meta.mime, onProgress: progress('Encoding audio') });
      download(out, `${base}.${item.ext}`);
      toast('Audio downloaded.');
      return;
    }
    case 'transcript-srt':
      download(new Blob([toSRT(segs)], { type: 'application/x-subrip' }), `${base}.srt`);
      return;
    case 'transcript-vtt':
      download(new Blob([toVTT(segs)], { type: 'text/vtt' }), `${base}.vtt`);
      return;
    case 'transcript-txt':
      download(new Blob([toTXT(segs)], { type: 'text/plain' }), `${base}.txt`);
      return;
    case 'trimmed': {
      if (!trim) return;
      const mime = chooseMime()?.mime ?? meta.mime;
      const out = await reencodeRange(await blobOrThrow(), { start: trim.start, end: trim.end, mime, video: true, hasAudio: meta.hasAudio, timingRepaired: meta.timingRepaired, sourceMime: meta.mime, onProgress: progress('Trimming') });
      download(out, `${base} (trimmed).${/mp4/.test(mime) ? 'mp4' : 'webm'}`);
      toast('Trimmed copy downloaded.');
    }
  }
}

export function downloadMenu(opts: MenuOptions): HTMLElement {
  const variant = opts.variant ?? 'secondary';
  const btn = h(
    'button',
    { class: variant === 'icon' ? 'icon-btn' : `btn ${variant}`, type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-label': variant === 'icon' ? 'Download' : undefined },
    icon('download', 18),
    variant === 'icon' ? null : h('span', null, 'Download'),
  );
  const wrap = h('div', { class: 'dl' }, btn);
  let menu: HTMLElement | undefined;

  const close = () => {
    if (!menu) return;
    menu.remove();
    menu = undefined;
    btn.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', onOutside, true);
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('resize', close);
    window.removeEventListener('scroll', onScroll, true);
  };
  const onScroll = (event: Event) => {
    if (event.target === document || (event.target instanceof Element && event.target.contains(btn))) close();
  };
  const onOutside = (e: Event) => {
    if (menu && !menu.contains(e.target as Node) && !btn.contains(e.target as Node)) close();
  };
  const onKey = (e: KeyboardEvent) => {
    if (!menu) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
      btn.focus();
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const items = [...menu.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]:not([aria-disabled="true"])')];
      const i = items.indexOf(document.activeElement as HTMLButtonElement);
      const n = items.length;
      items[(i + (e.key === 'ArrowDown' ? 1 : -1) + n) % n]?.focus();
    }
  };

  const open = () => {
    const meta = opts.getMeta();
    const trim = opts.getTrim?.();
    const groups = groupItems(buildDownloadItems(contextFor(meta, trim)));
    menu = h('div', { class: 'menu', role: 'menu', 'aria-label': 'Download options' });
    for (const g of groups) {
      menu.append(h('div', { class: 'menu-group', role: 'presentation' }, g.group));
      for (const it of g.items) {
        const sub = it.disabled ? it.reason : it.slow ? `Prepares a new file on this device` : undefined;
        const b = h(
          'button',
          { class: 'menu-item', type: 'button', role: 'menuitem', 'aria-disabled': it.disabled ? 'true' : null, title: it.disabled ? it.reason : undefined, 'data-kind': it.kind },
          h('span', { class: 'mi-main' }, h('span', { class: 'mi-label' }, it.label), sub ? h('span', { class: 'mi-sub' }, sub) : null),
          h('span', { class: 'mi-meta' }, h('span', { class: 'mi-type' }, it.type), it.size ? h('span', { class: 'mi-size' }, `${it.kind.startsWith('audio-wav') || it.kind === 'audio-encoded' || it.kind === 'video-convert' || it.kind === 'trimmed' ? '≈ ' : ''}${formatSize(it.size)}`) : null),
        );
        b.addEventListener('click', async () => {
          if (it.disabled) return;
          if (busy) {
            toast('Another file is still being prepared. Wait for it to finish.', 'error');
            return;
          }
          close();
          busy = true;
          try {
            await runItem(it, opts.getMeta(), opts.getTrim?.());
          } catch (err) {
            toast((err as Error).message || 'That download failed.', 'error', 8000);
          } finally {
            busy = false;
          }
        });
        menu.append(b);
      }
    }
    document.body.append(menu);
    const r = btn.getBoundingClientRect();
    const mw = Math.min(360, window.innerWidth - 16);
    menu.style.width = `${mw}px`;
    const left = Math.max(8, Math.min(window.innerWidth - mw - 8, r.right - mw));
    menu.style.left = `${left}px`;
    const below = window.innerHeight - r.bottom;
    const mh = menu.offsetHeight;
    menu.style.top = `${below >= mh + 12 || below > r.top ? r.bottom + 8 : Math.max(8, r.top - mh - 8)}px`;
    btn.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', onOutside, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', onScroll, true);
    menu.querySelector<HTMLButtonElement>('button[role="menuitem"]')?.focus({ preventScroll: true });
  };

  btn.addEventListener('click', () => (menu ? close() : open()));
  return wrap;
}
