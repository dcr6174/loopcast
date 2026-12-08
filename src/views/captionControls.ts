import { h } from '../dom';
import { CAPTION_LANGUAGES, koyalModel, type CaptionLanguage, type CaptionQuality } from '../models';

export function captionLanguageControl(value: CaptionLanguage, change: (value: CaptionLanguage) => void): HTMLElement {
  const select = h('select', { class: 'select', 'aria-label': 'Spoken language' });
  for (const [code, label] of Object.entries(CAPTION_LANGUAGES)) select.append(h('option', { value: code }, label));
  select.value = value;
  const note = h('small', { class: 'hint' });
  const updateNote = (language: CaptionLanguage) => {
    const model = koyalModel(language);
    note.hidden = !model;
    note.textContent = model ? `Koyal ${model.name} runs on this device. The first download is about 201 MB.` : '';
  };
  updateNote(value);
  select.onchange = () => {
    const selected = select.value as CaptionLanguage;
    updateNote(selected);
    change(selected);
  };
  return h('label', { class: 'field block' }, h('span', { class: 'field-label' }, 'Spoken language'), select, note);
}

function captionQualityControl(value: CaptionQuality, change: (value: CaptionQuality) => void): HTMLElement {
  const select = h('select', { class: 'select', 'aria-label': 'Subtitle quality' },
    h('option', { value: 'small' }, 'Higher accuracy'), h('option', { value: 'base' }, 'Faster download'));
  select.value = value;
  select.onchange = () => change(select.value as CaptionQuality);
  return h('label', { class: 'field block' }, h('span', { class: 'field-label' }, 'Subtitle quality'), select);
}

export function subtitleControls(language: CaptionLanguage, quality: CaptionQuality,
  setLanguage: (language: CaptionLanguage) => void, setQuality: (quality: CaptionQuality) => void): HTMLElement {
  const model = captionQualityControl(quality, setQuality);
  model.hidden = !!koyalModel(language);
  const spoken = captionLanguageControl(language, value => {
    model.hidden = !!koyalModel(value);
    setLanguage(value);
  });
  return h('div', { class: 'subtitle-controls' }, spoken, model);
}
