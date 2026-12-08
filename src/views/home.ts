// Home: the Record button and the library.
import { supportsRecording } from '../capture';
import { deleteRecording, getBlob, listRecordings, type Meta } from '../db';
import { clear, h, toast } from '../dom';
import { icon } from '../icons';
import { formatDate, formatDuration, formatSize } from '../lib/format';
import { resolveShortcut, isTypingTarget } from '../lib/shortcuts';
import { recoverRecording } from '../recovery';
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
  const ready = list.filter((m) => m.status === 'ready');

  const recordBtn = h('button', { class: 'btn primary xl record-btn', type: 'button', id: 'record-btn', disabled: !canRecord || storageError }, icon('record', 24), 'New recording');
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
    'section',
    { class: 'hero' },
    h('div', { class: 'hero-copy' },
      h('p', { class: 'studio-eyebrow' }, h('span', { class: 'dot' }), 'YOUR PRIVATE RECORDING STUDIO'),
      h('h1', null, 'Capture anything.', h('br'), h('span', { class: 'soft' }, 'Share on your terms.')),
      h('p', { class: 'lede' }, 'Record your screen, voice and camera. Edit, transcribe and export — all on your device.'),
      h('div', { class: 'studio-actions' }, recordBtn, h('p', { class: 'hint kbd-hint' }, canRecord ? h('span', null, 'Press ', h('kbd', null, 'R'), ' to start') : null))),
    h('div', { class: 'studio-preview', 'aria-hidden': 'true' },
      h('div', { class: 'studio-preview-head' }, h('span', { class: 'studio-lights' }, '● ● ●'), h('span', null, 'LOOPCAST STUDIO'), h('span', null, 'LOCAL')),
      h('div', { class: 'studio-screen' }, h('div', { class: 'studio-screen-mark' }, icon('monitor', 36), h('strong', null, 'Ready to capture'), h('span', null, 'Screen · Window · Tab')), h('div', { class: 'studio-camera' }, icon('camera', 26))),
      h('div', { class: 'studio-preview-foot' }, h('span', null, '●  STANDBY'), h('span', null, '00:00'), h('span', null, 'HD'))),
  );

  const recover = unfinished.map((m) => {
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
      await deleteRecording(m.id);
      toast('Discarded.');
      hooks.open('');
    });
    return box;
  });

  const search = h('input', { class: 'studio-search', type: 'search', placeholder: 'Search recordings…', 'aria-label': 'Search recordings' });
  const grid = h('ul', { class: 'grid', 'aria-label': 'Your recordings' });
  const noResults = h('p', { class: 'studio-no-results', role: 'status', hidden: true }, 'No recordings match your search.');
  const count = h('span', { class: 'count' }, String(ready.length));
  const items = ready.map((m) => ({ meta: m, element: card(m, hooks, urls) }));
  grid.append(...items.map((i) => i.element));
  search.addEventListener('input', () => {
    const query = search.value.trim().toLocaleLowerCase();
    let visible = 0;
    for (const item of items) {
      item.element.hidden = !item.meta.title.toLocaleLowerCase().includes(query);
      if (!item.element.hidden) visible++;
    }
    count.textContent = String(visible);
    noResults.hidden = visible !== 0;
  });
  const stat = (label: string, value: string) => h('div', { class: 'studio-stat' }, h('span', null, label), h('strong', null, value));
  const stats = h('section', { class: 'studio-stats', 'aria-label': 'Library overview' },
    stat('RECORDINGS', String(ready.length)),
    stat('TOTAL DURATION', formatDuration(ready.reduce((sum, m) => sum + m.duration, 0))),
    stat('LOCAL VIDEO STORAGE', formatSize(ready.reduce((sum, m) => sum + m.size, 0))),
    stat('UPLOADS', 'None'));
  const library = h('section', { class: 'library studio-library' },
    h('div', { class: 'section-head studio-library-head' }, h('div', { class: 'studio-library-title' }, h('h2', null, 'Your recordings'), count), ready.length ? search : null),
    ready.length ? grid : h('div', { class: 'empty big', id: 'empty' }, h('div', { class: 'empty-art', 'aria-hidden': 'true' }, icon('film', 36)), h('h2', null, 'Your story starts here'), h('p', null, canRecord ? 'Start a recording and your private library will appear here.' : 'Open Loopcast on a supported desktop browser to record.')),
    noResults);

  root.append(h('section', { class: 'page' }, hero, unsupported, storageNotice, ...recover, stats, library));

  const onKey = (e: KeyboardEvent) => {
    if (document.querySelector('dialog[open]')) return;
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
