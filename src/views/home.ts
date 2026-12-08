// Home: the Record button and the library.
import { supportsRecording } from '../capture';
import { getBlob, listRecordings, type Meta } from '../db';
import { clear, h, toast } from '../dom';
import { icon } from '../icons';
import { formatDate, formatDuration, formatSize } from '../lib/format';
import { resolveShortcut, isTypingTarget } from '../lib/shortcuts';
import { recoverRecording, discardRecording } from '../recovery';
import { ownershipAvailable } from '../ownership';
import { downloadMenu } from './downloadMenu';
import { showShortcuts } from './shortcutsDialog';

export interface HomeHooks {
  record(): void;
  open(id: string): void;
}

function isPhoneLike(): boolean {
  return matchMedia('(pointer: coarse)').matches || window.innerWidth < 700;
}

function card(meta: Meta, hooks: HomeHooks, urls: string[]): HTMLElement {
  let thumbEl: HTMLElement;
  if (meta.thumb) {
    const u = URL.createObjectURL(meta.thumb);
    urls.push(u);
    thumbEl = h('img', { class: 'thumb-img', src: u, alt: '', loading: 'lazy', decoding: 'async' });
  } else {
    thumbEl = h('div', { class: 'thumb-ph' }, icon('film', 28));
  }
  const preview = h('div', { class: 'preview', 'aria-hidden': 'true' });
  const thumb = h('div', { class: 'thumb' }, thumbEl, preview, h('span', { class: 'chip' }, formatDuration(meta.duration)), meta.hasAudio ? null : h('span', { class: 'chip left' }, 'No audio'));
  const link = h('a', { class: 'card-link', href: `#/r/${meta.id}`, 'aria-label': `${meta.title}, ${formatDuration(meta.duration)}` }, thumb, h('div', { class: 'card-text' }, h('h3', { class: 'card-title' }, meta.title), h('p', { class: 'card-meta' }, `${formatSize(meta.size)} · ${formatDate(meta.createdAt)}`)));
  link.addEventListener('click', (e) => {
    e.preventDefault();
    hooks.open(meta.id);
  });

  // Hover preview: a short, muted, looping peek. Only on devices with a real hover, never with reduced motion.
  const canHover = matchMedia('(hover: hover)').matches && !matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (canHover) {
    let timer: number | undefined;
    let vurl: string | undefined;
    let video: HTMLVideoElement | undefined;
    const stop = () => {
      window.clearTimeout(timer);
      thumb.classList.remove('previewing');
      if (video) {
        video.pause();
        video.removeAttribute('src');
        video.load();
        video.remove();
        video = undefined;
      }
      if (vurl) URL.revokeObjectURL(vurl);
      vurl = undefined;
    };
    const begin = () => {
      timer = window.setTimeout(async () => {
        const blob = await getBlob(meta.id);
        if (!blob || !link.matches(':hover, :focus-visible')) return;
        vurl = URL.createObjectURL(blob);
        video = h('video', { muted: true, playsinline: true, preload: 'auto', tabindex: '-1' });
        video.muted = true;
        video.src = vurl;
        video.addEventListener('timeupdate', () => video && video.currentTime > 3.5 && (video.currentTime = 0));
        video.addEventListener('playing', () => thumb.classList.add('previewing'), { once: true });
        preview.append(video);
        void video.play().catch(() => undefined);
      }, 450);
    };
    link.addEventListener('pointerenter', begin);
    link.addEventListener('pointerleave', stop);
    link.addEventListener('focus', begin);
    link.addEventListener('blur', stop);
  }

  const dl = downloadMenu({ getMeta: () => meta, variant: 'icon' });
  return h('li', { class: 'card' }, link, h('div', { class: 'card-actions' }, dl));
}

export async function renderHome(root: HTMLElement, hooks: HomeHooks): Promise<() => void> {
  clear(root);
  const urls: string[] = [];
  const canRecord = supportsRecording();
  let list: Meta[] = [];
  let storageError = false;
  try {
    list = await listRecordings();
  } catch {
    storageError = true;
  }
  const unfinished = list.filter((m) => m.status === 'recording');
  const canRecover = unfinished.length ? await ownershipAvailable() : true;
  const ready = list.filter((m) => m.status === 'ready');

  const recordBtn = h('button', { class: 'btn primary record-btn', type: 'button', id: 'record-btn', disabled: !canRecord || storageError }, icon('record', 19), 'New recording', canRecord && !storageError ? h('kbd', { 'aria-hidden': 'true' }, 'R') : null);
  recordBtn.addEventListener('click', hooks.record);

  const unsupported = !canRecord
    ? h(
        'div',
        { class: 'notice info', role: 'status', id: 'unsupported' },
        icon(isPhoneLike() ? 'smartphone' : 'alert', 20),
        h('p', null, isPhoneLike() ? 'Recording works on desktop browsers only (Chrome, Edge or Firefox on a computer). You can still watch, download and manage recordings here.' : 'This browser cannot record your screen. Use the latest Chrome, Edge or Firefox on a computer, and open this page over HTTPS.'),
      )
    : null;
  const storageNotice = storageError ? h('div', { class: 'notice', role: 'alert' }, h('p', null, 'Loopcast cannot use browser storage here (private mode or blocked). Open it in a normal window to record and save.')) : null;

  const hero = h(
    'section', { class: 'hero', 'aria-labelledby': 'studio-title' },
    h('div', { class: 'hero-copy' },
      h('h1', { id: 'studio-title' }, 'Record your', h('br'), h('em', null, 'screen.')),
      h('p', { class: 'lede' }, 'Capture a walkthrough with your voice and camera. Trim, transcribe and save it right in this browser.'),
      recordBtn,
    ),
    h('div', { class: 'tape-stage', 'aria-hidden': 'true' },
      h('div', { class: 'tape-grid' }),
      h('img', { class: 'tape', src: new URL('../assets/video-cassette.webp', import.meta.url).href, alt: '', width: 1000, height: 730, draggable: 'false' }),
    ),
  );

  const recover = (canRecover ? unfinished : []).map((m) => {
    const msg = h('p', { class: 'recover-text' }, h('strong', null, 'Recover last recording?'), ` Loopcast found an unfinished recording from ${formatDate(m.createdAt)} (${formatSize(m.size)}). The browser or tab closed before it was saved.`);
    const keep = h('button', { class: 'btn secondary', type: 'button', 'data-recover': 'yes' }, 'Recover');
    const drop = h('button', { class: 'btn ghost', type: 'button', 'data-recover': 'no' }, 'Discard');
    const box = h('div', { class: 'recover', role: 'region', 'aria-label': 'Recover recording' }, msg, h('div', { class: 'recover-actions' }, keep, drop));
    keep.addEventListener('click', async () => {
      keep.disabled = drop.disabled = true;
      keep.textContent = 'Recovering…';
      try {
        const r = await recoverRecording(m);
        toast(r ? 'Recording recovered.' : 'Nothing could be recovered from that recording.', r ? 'info' : 'error');
      } catch (err) {
        toast(`Recovery failed: ${(err as Error).message}`, 'error');
      }
      hooks.open('');
    });
    drop.addEventListener('click', async () => {
      keep.disabled = drop.disabled = true;
      try { await discardRecording(m.id); toast('Discarded.'); }
      catch (err) { toast((err as Error).message, 'error'); }
      hooks.open('');
    });
    return box;
  });

  const grid = h('ul', { class: 'grid', 'aria-label': 'Your recordings' }, ...ready.map((m) => card(m, hooks, urls)));
  const library = h('section', { class: 'library', 'aria-labelledby': 'library-title' },
    h('div', { class: 'section-head' },
      h('h2', { id: 'library-title' }, 'Recording library'),
      !storageError ? h('span', { class: 'count', 'aria-label': `${ready.length} recordings` }, String(ready.length)) : null,
      ready.length ? h('span', { class: 'library-size' }, formatSize(ready.reduce((sum, m) => sum + m.size + (m.screenBytes ?? 0), 0)), ' on this device') : null,
    ),
    ready.length ? grid : h('div', { class: 'library-empty', id: 'empty' },
      h('div', { class: 'empty-reel', 'aria-hidden': 'true' }, icon('film', 24)),
      h('h3', null, storageError ? 'Library unavailable' : 'No recordings yet'),
      h('p', null, storageError ? 'Allow site storage to open your library.' : canRecord ? 'Your first recording will appear here when you stop and save.' : 'This library shows recordings saved in this browser.'),
    ),
  );

  root.append(h('section', { class: 'page' }, hero, unsupported, storageNotice, ...(!canRecover && unfinished.length ? [h('div', { class: 'notice info', role: 'status' }, h('p', null, 'A recording may be active in another tab. Recovery and discard are unavailable until ownership is released. Refresh the library after stopping the recording.'))] : []), ...recover, library));

  const onKey = (e: KeyboardEvent) => {
    if (root.inert || document.querySelector('dialog[open]')) return;
    const el = e.target as HTMLElement | null;
    if (isTypingTarget(el?.tagName, !!el?.isContentEditable)) return;
    const a = resolveShortcut('home', { key: e.key, shift: e.shiftKey, ctrl: e.ctrlKey, alt: e.altKey, meta: e.metaKey });
    if (a === 'record' && canRecord && !storageError) {
      e.preventDefault();
      hooks.record();
    } else if (a === 'help') {
      e.preventDefault();
      showShortcuts('home');
    }
  };
  document.addEventListener('keydown', onKey);
  return () => {
    document.removeEventListener('keydown', onKey);
    urls.forEach((u) => URL.revokeObjectURL(u));
  };
}
