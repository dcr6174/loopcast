import { deleteEverything, listRecordings, storageEstimate } from '../db';
import { withOwnership } from '../ownership';
import { confirmDialog, h, toast } from '../dom';
import { icon, type IconName } from '../icons';
import { formatSize } from '../lib/format';
import { QUALITIES } from '../lib/layout';
import { clearPrefs, loadPrefs, savePrefs } from '../prefs';
import { subtitleControls } from './captionControls';
import { syncControl } from './syncControl';
import { pipSupported } from '../recordingBar';
import { showShortcuts } from './shortcutsDialog';

const sections = [
  { id: 'recording', title: 'Recording', glyph: 'record' },
  { id: 'storage', title: 'Storage', glyph: 'film' },
  { id: 'privacy', title: 'Privacy', glyph: 'lock' },
] as const;

function defaults(): HTMLElement {
  const prefs = loadPrefs();
  const quality = h('fieldset', { class: 'quality-tiles' }, h('legend', null, 'Capture quality'));
  for (const q of QUALITIES) {
    const radio = h('input', { type: 'radio', name: 'default-quality', value: q.id, checked: prefs.quality === q.id });
    radio.onchange = () => { prefs.quality = q.id; savePrefs(prefs); };
    quality.append(h('label', null, radio, h('span', null, h('strong', null, q.label), h('small', null, q.height ? `Up to ${q.height}p` : 'Native size'))));
  }
  const setting = (id: string, key: 'fps60' | 'systemAudio' | 'countdown' | 'floatingBar' | 'autoCaptions', title: string, detail: string) => {
    const input = h('input', { class: 'switch', id, type: 'checkbox', role: 'switch', checked: prefs[key] });
    input.onchange = () => { prefs[key] = input.checked; savePrefs(prefs); };
    return h('label', { class: 'settings-row' }, h('span', null, h('strong', null, title), h('small', null, detail)), input);
  };
  return h('section', { class: 'settings-card' }, h('h2', null, 'Recording defaults'),
    h('p', { class: 'settings-desc' }, 'Choose how each new recording starts.'), quality,
    syncControl(prefs.syncMs, ms => { prefs.syncMs = ms; savePrefs(prefs); }),
    setting('s-60', 'fps60', '60 frames per second', 'Capture faster movement in larger files.'),
    setting('s-sys', 'systemAudio', 'Computer sound', 'Include shared audio when the browser offers it.'),
    setting('s-count', 'countdown', 'Countdown', 'Count down three seconds before capture.'),
    setting('s-captions', 'autoCaptions', 'Automatic subtitles', 'Generate subtitles on this device after saving. The speech model downloads on first use.'),
    subtitleControls(prefs.captionLanguage, prefs.captionQuality,
      language => { prefs.captionLanguage = language; savePrefs(prefs); },
      quality => { prefs.captionQuality = quality; savePrefs(prefs); }),
    pipSupported() ? setting('s-pip', 'floatingBar', 'Floating controls', 'Keep the recording controls above other windows when supported.') : null);
}

function storage(onClear: () => void): HTMLElement {
  const summary = h('p', { class: 'storage-stat', id: 'usage', role: 'status' }, 'Checking storage…');
  const quota = h('p', { class: 'settings-desc' });
  void Promise.all([listRecordings(), storageEstimate()]).then(([list, est]) => {
    const size = list.reduce((sum, m) => sum + m.size + (m.screenBytes ?? 0), 0);
    summary.textContent = `${formatSize(size)} · ${list.length} recording${list.length === 1 ? '' : 's'}`;
    quota.textContent = est ? `Site data uses ${formatSize(est.usage)} of the browser’s estimated ${formatSize(est.quota)} quota.` : 'Your browser manages the space available for recordings.';
  }).catch(() => { summary.textContent = 'Storage information is unavailable.'; });
  const wipe = h('button', { class: 'btn danger', type: 'button', id: 'delete-all' }, icon('trash', 16), 'Delete everything');
  wipe.onclick = async () => {
    if (!await confirmDialog({ title: 'Delete everything?', message: 'This permanently erases recordings, transcripts and preferences in this browser.', confirm: 'Delete everything', danger: true })) return;
    try { await withOwnership(deleteEverything); clearPrefs(); toast('Local recordings and preferences deleted.'); onClear(); }
    catch (err) { toast((err as Error).message || 'Could not clear local storage.', 'error'); }
  };
  return h('section', { class: 'settings-card' }, h('h2', null, 'Local storage'), summary, quota,
    h('div', { class: 'storage-clear' }, h('h3', null, 'Clear this studio'), h('p', null, 'Download any clips you want to keep before clearing your library.'), wipe));
}

function privacy(): HTMLElement {
  const item = (glyph: IconName, title: string, body: string) => h('div', { class: 'privacy-item' }, icon(glyph, 21), h('div', null, h('h3', null, title), h('p', null, body)));
  return h('section', { class: 'settings-card' }, h('h2', null, 'Privacy'),
    item('lock', 'Stored in this browser', 'Recordings, thumbnails, ink and transcripts stay in this browser profile. Download a copy to use it elsewhere.'),
    item('mic', 'You control the inputs', 'The microphone and camera start off each session. You choose the screen, window or tab to share.'),
    item('captions', 'On-device subtitles', 'When you generate subtitles, Loopcast downloads the selected speech model from Hugging Face. Your audio is processed locally.'),
    h('a', { class: 'plink', href: 'https://github.com/dcr6174/loopcast', target: '_blank', rel: 'noopener' }, 'View source on GitHub'));
}

export function renderSettings(root: HTMLElement, section: string, back: string): void {
  const active = sections.find(s => s.id === section) ?? sections[0];
  const nav = h('nav', { class: 'settings-nav', 'aria-label': 'Settings sections' },
    ...sections.map(s => h('a', { href: `#/settings/${s.id}`, 'aria-current': s === active ? 'page' : undefined }, icon(s.glyph, 18), s.title)),
    h('button', { type: 'button', onclick: () => showShortcuts() }, icon('keyboard', 18), 'Shortcuts'));
  root.replaceChildren(h('div', { class: 'settings-page page' },
    h('a', { class: 'settings-back', href: back }, icon('back', 16), back.startsWith('#/r/') ? 'Back to recording' : 'Back to studio'),
    h('h1', null, 'Studio settings'),
    h('div', { class: 'settings-layout' }, nav, active.id === 'privacy' ? privacy() : active.id === 'storage' ? storage(() => { location.hash = '#/'; }) : defaults())));
}
