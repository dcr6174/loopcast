import { deleteEverything, listRecordings, storageEstimate } from '../db';
import { withOwnership } from '../ownership';
import { confirmDialog, h, openModal, toast } from '../dom';
import { icon } from '../icons';
import { formatSize } from '../lib/format';
import { QUALITIES, type QualityId } from '../lib/layout';
import { clearPrefs, loadPrefs, savePrefs } from '../prefs';
import { pipSupported } from '../recordingBar';
import { showShortcuts } from './shortcutsDialog';

export const PRIVACY_POINTS = [
  'Everything stays in this browser. Recordings, thumbnails and transcripts are saved in IndexedDB on your device.',
  'Nothing is uploaded. There is no account, no analytics, no cookies and no web fonts.',
  'The only network request Loopcast ever makes is the one-time download of the speech model from Hugging Face, and only if you choose Transcribe. After that it runs on your device.',
];

export function openSettings(onChange: () => void): void {
  const prefs = loadPrefs();
  const save = () => savePrefs(prefs);

  const sw = (id: string, title: string, desc: string, checked: boolean, on: (v: boolean) => void) => {
    const input = h('input', { type: 'checkbox', role: 'switch', class: 'switch', id, checked });
    input.addEventListener('change', () => {
      on(input.checked);
      save();
    });
    return h('label', { class: 'row', for: id }, h('span', { class: 'row-text' }, h('span', { class: 'row-title' }, title), h('span', { class: 'row-desc' }, desc)), input);
  };

  const qSeg = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'Default quality' });
  for (const q of QUALITIES) {
    const input = h('input', { type: 'radio', name: 'sq', id: `sq-${q.id}`, value: q.id, checked: prefs.quality === q.id });
    input.addEventListener('change', () => {
      prefs.quality = q.id as QualityId;
      save();
    });
    qSeg.append(input, h('label', { for: `sq-${q.id}`, title: q.hint }, q.label));
  }

  const usage = h('p', { class: 'hint', id: 'usage' }, 'Checking…');
  void Promise.all([listRecordings(), storageEstimate()]).then(([list, est]) => {
    const total = list.reduce((n, r) => n + r.size, 0);
    usage.textContent = `${list.length} ${list.length === 1 ? 'recording' : 'recordings'} · ${formatSize(total)}${est ? ` · browser reports ${formatSize(est.usage)} used of ${formatSize(est.quota)} available` : ''}`;
  });

  const wipe = h('button', { class: 'btn danger', type: 'button', id: 'delete-all' }, icon('trash', 18), 'Delete everything');
  const body = h(
    'div',
    { class: 'modal-body' },
    h('section', { class: 'sec' }, h('h3', null, h('span', { class: 'lockbadge' }, icon('lock', 16)), 'Your privacy'), h('ul', { class: 'points' }, ...PRIVACY_POINTS.map((p) => h('li', null, p)))),
    h('section', { class: 'sec' }, h('h3', null, 'Recording defaults'), h('div', { class: 'field block' }, h('span', { class: 'field-label' }, 'Quality'), qSeg),
      sw('s-60', '60 frames per second', 'Smoother motion, bigger files', prefs.fps60, (v) => (prefs.fps60 = v)),
      sw('s-count', '3-2-1 countdown', 'A moment to get ready', prefs.countdown, (v) => (prefs.countdown = v)),
      sw('s-sys', 'Computer sound', 'Include tab or system audio when available', prefs.systemAudio, (v) => (prefs.systemAudio = v)),
      pipSupported() ? sw('s-pip', 'Floating control bar', 'Pops out above other windows when allowed', prefs.floatingBar, (v) => (prefs.floatingBar = v)) : null),
    h('section', { class: 'sec' }, h('h3', null, 'Storage'), usage, h('p', { class: 'hint' }, 'Deleting removes recordings, transcripts and settings from this browser. It cannot be undone.'), wipe),
    h('section', { class: 'sec row-links' }, h('button', { class: 'btn ghost', type: 'button', onclick: () => showShortcuts() }, icon('keyboard', 18), 'Keyboard shortcuts'), h('a', { class: 'btn ghost', href: 'https://github.com/dcr6174/loopcast', target: '_blank', rel: 'noopener' }, 'Source on GitHub')),
  );
  const m = openModal({ title: 'Settings and privacy', body, className: 'settings' });
  wipe.addEventListener('click', async () => {
    const ok = await confirmDialog({ title: 'Delete everything?', message: 'All recordings, transcripts and settings in this browser will be erased. This cannot be undone.', confirm: 'Delete everything', danger: true });
    if (!ok) return;
    try {
      await withOwnership(deleteEverything);
      clearPrefs();
      toast('Everything was deleted.');
      m.close();
      onChange();
    } catch (err) {
      toast(`Could not delete: ${(err as Error).message}`, 'error');
    }
  });
}
