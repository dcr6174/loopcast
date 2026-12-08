import { h } from '../dom';

export function syncControl(value: number, save: (ms: number) => void): HTMLElement {
  const select = h('select', { class: 'select', 'aria-label': 'Audio and video timing' });
  for (const ms of [0, 50, 100, 200, 300, 500, -50, -100, -200, -300, -500]) {
    select.append(h('option', { value: String(ms) }, ms === 0 ? 'Default timing' : `Delay ${ms > 0 ? 'audio' : 'video'} by ${Math.abs(ms)} ms`));
  }
  select.value = String(value);
  select.onchange = () => save(Number(select.value));
  return h('label', { class: 'field block sync-field' }, h('span', { class: 'field-label' }, 'Audio and video timing'), select,
    h('small', { class: 'hint' }, 'If you hear a clap before you see it, delay the audio. If you see it first, delay the video.'));
}
