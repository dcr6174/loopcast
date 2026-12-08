import './style.css';
import { $, h } from './dom';
import { icon } from './icons';
import { runRecordFlow, isRecordingActive } from './recordFlow';
import { renderHome } from './views/home';
import { renderPlayer } from './views/player';
import { openSettings } from './views/settings';
import { showShortcuts } from './views/shortcutsDialog';

const main = $('#main');
let teardown: (() => void) | undefined;
let renderToken = 0;

function route(): { name: 'home' } | { name: 'player'; id: string } {
  const m = location.hash.match(/^#\/r\/([\w-]+)/);
  return m ? { name: 'player', id: m[1] } : { name: 'home' };
}

const go = (hash: string) => {
  if (location.hash === hash || (hash === '#/' && !location.hash)) void render();
  else location.hash = hash;
};

async function render(): Promise<void> {
  const token = ++renderToken;
  teardown?.();
  teardown = undefined;
  const r = route();
  const hooks = {
    record: async () => {
      if (isRecordingActive()) return;
      const res = await runRecordFlow();
      if (res.id) go(`#/r/${res.id}`);
      else if (route().name === 'home') void render();
    },
    open: (id: string) => go(id ? `#/r/${id}` : '#/'),
  };
  let td: () => void;
  if (r.name === 'player') td = await renderPlayer(main, r.id, () => go('#/'));
  else td = await renderHome(main, hooks);
  if (token !== renderToken) {
    td();
    return;
  }
  teardown = td;
  document.title = r.name === 'player' ? 'Recording - Loopcast' : 'Loopcast: private screen recorder';
  main.focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

window.addEventListener('hashchange', () => {
  if (isRecordingActive()) return;
  void render();
});

const settingsBtn = h('button', { class: 'icon-btn', type: 'button', id: 'settings-btn', 'aria-label': 'Settings and privacy' }, icon('settings', 20));
settingsBtn.addEventListener('click', () => openSettings(() => void render()));
const helpBtn = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Keyboard shortcuts' }, icon('keyboard', 20));
helpBtn.addEventListener('click', () => showShortcuts());
$('#top-actions').append(helpBtn, settingsBtn);
for (const id of ['#privacy-link', '#privacy-link-2']) {
  $(id).addEventListener('click', (e) => {
    e.preventDefault();
    openSettings(() => void render());
  });
}

void render();
