import { h, openModal } from '../dom';
import { keyLabel, SHORTCUTS, type Scope } from '../lib/shortcuts';

const TITLES: Record<Scope, string> = { home: 'Library', setup: 'Setup', recording: 'While recording', player: 'Watching a recording' };

export function showShortcuts(focus?: Scope): void {
  const body = h('div', { class: 'modal-body' }, h('p', { class: 'hint' }, 'Shortcuts work while the Loopcast tab is in focus. While you record another window, use the recording bar.'));
  const order: Scope[] = focus ? [focus, ...(['home', 'setup', 'recording', 'player'] as Scope[]).filter((s) => s !== focus)] : ['home', 'setup', 'recording', 'player'];
  for (const scope of order) {
    const list = h('dl', { class: 'keys' });
    for (const s of SHORTCUTS.filter((x) => x.scope === scope)) {
      list.append(h('div', null, h('dt', null, ...s.keys.flatMap((k, i) => [i ? ' or ' : '', h('kbd', null, keyLabel(k))])), h('dd', null, s.label)));
    }
    body.append(h('h3', { class: 'kh' }, TITLES[scope]), list);
  }
  openModal({ title: 'Keyboard shortcuts', body, className: 'small' });
}
