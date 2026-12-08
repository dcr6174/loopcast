// Transcript tab: Transcribe button with progress, searchable list, exports.
import { updateMeta, getBlob, type Meta, type Transcript } from '../db';
import { download, h, toast, announce } from '../dom';
import { icon } from '../icons';
import { formatSize, safeFileName } from '../lib/format';
import { highlightParts, searchSegments } from '../lib/search';
import { shortStamp, toSRT, toTXT, toVTT, type Segment } from '../lib/subtitles';
import { CAPTION_LANGUAGES, captionLanguage, speechModel } from '../models';
import { subtitleControls } from './captionControls';
import { loadPrefs, savePrefs } from '../prefs';
import { startTranscription, type TranscribeJob } from '../transcribe';

export interface TranscriptPanel {
  el: HTMLElement;
  /** Highlights the line being spoken. */
  setActive(index: number): void;
  generate(): Promise<void>;
  destroy(): void;
}

export function createTranscriptPanel(meta: Meta, hooks: { onSeek(t: number): void; onChange(meta: Meta): void }): TranscriptPanel {
  const root = h('div', { class: 'tpanel' });
  let job: TranscribeJob | undefined;
  let preparing = false;
  let disposed = false;
  let query = '';
  let activeIdx = -1;
  let listEl: HTMLElement | undefined;
  let lineEls: HTMLElement[] = [];

  let language = captionLanguage(meta.transcript?.language ?? loadPrefs().captionLanguage);
  let quality = loadPrefs().captionQuality;

  function renderStart() {
    root.replaceChildren();
    if (!meta.hasAudio) {
      root.append(
        h('div', { class: 'empty small' }, icon('mic', 24), h('h3', null, 'No audio in this recording'), h('p', null, 'There is nothing to transcribe. Next time, switch on the microphone or computer sound before you record.')),
      );
      return;
    }
    const controls = subtitleControls(language, quality, selected => {
      language = selected;
      savePrefs({ ...loadPrefs(), captionLanguage: selected });
    }, selected => {
      quality = selected;
      savePrefs({ ...loadPrefs(), captionQuality: selected });
    });
    const go = h('button', { class: 'btn primary', type: 'button', id: 'transcribe-btn' }, meta.transcript ? 'Replace subtitles' : 'Generate subtitles');
    go.addEventListener('click', start);
    root.append(
      h(
        'div',
        { class: 'empty small' },
        icon('captions', 24),
        h('h3', null, 'Subtitles and transcript'),
        h('p', null, 'Turn the speech into text you can search, click to jump, and export. It runs on this device.'),
        controls,
        go,
        meta.transcript ? h('button', { type: 'button', class: 'btn ghost sm', onclick: renderReady }, 'Keep current subtitles') : null,
        h('p', { class: 'hint fine' }, 'Speech models download from Hugging Face on first use and are cached in this browser.'),
      ),
    );
  }

  function renderWorking(status: string, fraction?: number, detail?: string) {
    let bar = root.querySelector<HTMLElement>('.progress > span');
    if (!bar) {
      root.replaceChildren();
      const cancel = h('button', { class: 'btn ghost', type: 'button', id: 'transcribe-cancel' }, 'Cancel');
      cancel.addEventListener('click', () => {
        job?.cancel();
      });
      const track = h('div', { class: 'progress', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-label': 'Transcription progress' }, h('span'));
      root.append(
        h('div', { class: 'empty small working' }, h('h3', { id: 'tstatus', 'aria-live': 'polite' }, status), track, h('p', { class: 'hint', id: 'tdetail' }, detail ?? ''), cancel),
      );
      bar = track.firstElementChild as HTMLElement;
    }
    root.querySelector('#tstatus')!.textContent = status;
    const detailEl = root.querySelector('#tdetail');
    if (detailEl) detailEl.textContent = detail ?? '';
    const track = root.querySelector<HTMLElement>('.progress')!;
    if (fraction == null) {
      track.classList.add('indeterminate');
      track.removeAttribute('aria-valuenow');
      bar.style.transform = '';
    } else {
      track.classList.remove('indeterminate');
      track.setAttribute('aria-valuenow', String(Math.round(fraction * 100)));
      bar.style.transform = `scaleX(${Math.max(0.02, Math.min(1, fraction))})`;
    }
  }

  async function start() {
    if (disposed || preparing || job || !meta.hasAudio) return;
    preparing = true;
    const blob = await getBlob(meta.id).catch(() => undefined);
    preparing = false;
    if (disposed) return;
    if (!blob) {
      toast('The recording file is missing from this browser.', 'error');
      return;
    }
    const model = speechModel(language, quality);
    let downloadFrac: number | undefined;
    renderWorking('Preparing the audio…');
    job = startTranscription(blob, quality, language, {
      onStatus: (m) => renderWorking(m, downloadFrac !== undefined && downloadFrac < 1 ? downloadFrac : undefined),
      onDownload: (loaded, total) => {
        downloadFrac = total ? loaded / total : undefined;
        renderWorking(downloadFrac !== undefined && downloadFrac < 1 ? 'Downloading the speech model (one time)…' : 'Loading the speech model…', downloadFrac !== undefined && downloadFrac < 1 ? downloadFrac : undefined, `${formatSize(loaded)} of ${formatSize(total)}`);
      },
      onProgress: (done, total) => {
        downloadFrac = 1;
        renderWorking(`Transcribing… ${done} of ${total}`, done / total);
      },
    });
    try {
      const out = await job.promise;
      if (disposed) return;
      const transcript: Transcript = { segments: out.segments, model: model.id, language, device: out.device, createdAt: Date.now() };
      const next = (await updateMeta(meta.id, { transcript })) ?? { ...meta, transcript };
      Object.assign(meta, next);
      hooks.onChange(meta);
      announce('Transcript ready');
      renderReady();
    } catch (err) {
      if (disposed) return;
      const e = err as Error;
      if (e.name === 'AbortError') {
        toast('Transcription cancelled.');
      } else {
        toast(e.message, 'error', 10_000);
        root.replaceChildren();
        renderStart();
        root.prepend(h('p', { class: 'notice', role: 'alert' }, e.message));
        return;
      }
      renderStart();
    } finally {
      job = undefined;
    }
  }

  function renderReady() {
    const segs = meta.transcript?.segments ?? [];
    root.replaceChildren();
    if (!segs.length) {
      root.append(h('div', { class: 'empty small' }, icon('captions', 24), h('h3', null, 'No speech found'), h('p', null, 'Loopcast could not hear any words in this recording.'), redoBtn()));
      return;
    }
    const search = h('input', { class: 'input', type: 'search', id: 'tsearch', placeholder: 'Search the transcript', 'aria-label': 'Search the transcript', autocomplete: 'off' });
    const count = h('span', { class: 'hint count', 'aria-live': 'polite' });
    const copy = h('button', { class: 'btn ghost sm', type: 'button' }, icon('copy', 16), 'Copy');
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(toTXT(segs, true));
        toast('Transcript copied.');
      } catch {
        toast('Copying was blocked by the browser. Use the Download menu instead.', 'error');
      }
    });
    const exp = (label: string, make: () => Blob, ext: string) => {
      const b = h('button', { class: 'btn ghost sm', type: 'button', 'data-export': ext }, label);
      b.addEventListener('click', () => download(make(), `${safeFileName(meta.title)}.${ext}`));
      return b;
    };
    const edit = h('button', { class: 'btn ghost sm', type: 'button', onclick: editCaptions }, 'Edit captions');
    root.append(
      h('p', { class: 'hint' }, CAPTION_LANGUAGES[captionLanguage(meta.transcript?.language)]),
      h('div', { class: 'tools' }, search, count),
      h('div', { class: 'tactions' }, copy, exp('SRT', () => new Blob([toSRT(segs)], { type: 'application/x-subrip' }), 'srt'), exp('VTT', () => new Blob([toVTT(segs)], { type: 'text/vtt' }), 'vtt'), exp('TXT', () => new Blob([toTXT(segs)], { type: 'text/plain' }), 'txt'), edit, redoBtn()),
    );
    listEl = h('ol', { class: 'lines', lang: meta.transcript?.language ?? 'en', dir: 'auto', 'aria-label': 'Transcript lines' });
    root.append(listEl);
    const paint = () => {
      const hits = query ? new Map(searchSegments(segs, query).map((x) => [x.index, x.ranges])) : undefined;
      count.textContent = hits ? (hits.size ? `${hits.size} ${hits.size === 1 ? 'line' : 'lines'}` : 'No matches') : '';
      listEl!.replaceChildren();
      lineEls = [];
      segs.forEach((s, i) => {
        if (hits && !hits.has(i)) {
          lineEls.push(undefined as unknown as HTMLElement);
          return;
        }
        const text = h('span', { class: 'ltext' });
        for (const p of hits ? highlightParts(s.text, hits.get(i)!) : [{ text: s.text, hit: false }]) {
          text.append(p.hit ? h('mark', null, p.text) : p.text);
        }
        const btn = h('button', { class: 'line', type: 'button', 'data-i': String(i), 'aria-label': `Jump to ${shortStamp(s.start)}` }, h('span', { class: 'ts' }, shortStamp(s.start)), text);
        btn.addEventListener('click', () => hooks.onSeek(s.start));
        const li = h('li', null, btn);
        lineEls.push(li);
        listEl!.append(li);
      });
      setActive(activeIdx, true);
    };
    search.addEventListener('input', () => {
      query = search.value;
      paint();
    });
    paint();
  }

  function editCaptions() {
    const transcript = meta.transcript;
    if (!transcript) return;
    const drafts = transcript.segments.map(segment => {
      const input = h('textarea', { class: 'input', rows: '2', dir: 'auto', lang: transcript.language ?? 'en',
        'aria-label': `Caption at ${shortStamp(segment.start)}` });
      input.value = segment.text;
      return input;
    });
    const save = h('button', { class: 'btn primary sm', type: 'button' }, 'Save captions');
    const cancel = h('button', { class: 'btn ghost sm', type: 'button', onclick: renderReady }, 'Cancel');
    save.onclick = async () => {
      const empty = drafts.find(input => !input.value.trim());
      if (empty) { empty.focus(); toast('Enter text for this caption.', 'error'); return; }
      save.disabled = cancel.disabled = true;
      try {
        const segments = transcript.segments.map((segment, i) => ({ ...segment, text: drafts[i].value.trim() }));
        const next = await updateMeta(meta.id, { transcript: { ...transcript, segments } });
        if (!next || disposed) return;
        Object.assign(meta, next);
        hooks.onChange(meta);
        renderReady();
        toast('Captions saved.');
      } catch { toast('Could not save the captions. Try again.', 'error'); }
      finally { save.disabled = cancel.disabled = false; }
    };
    root.replaceChildren(h('div', { class: 'tactions' }, save, cancel),
      h('div', { class: 'caption-edits' }, ...drafts.map((input, i) => h('label', { class: 'field block' },
        h('span', { class: 'ts' }, shortStamp(transcript.segments[i].start)), input))));
    drafts[0]?.focus();
  }

  function redoBtn() {
    const b = h('button', { class: 'btn ghost sm', type: 'button', id: 'redo-btn' }, 'Regenerate');
    b.addEventListener('click', renderStart);
    return b;
  }

  function setActive(i: number, force = false) {
    if (i === activeIdx && !force) return;
    activeIdx = i;
    if (!listEl) return;
    listEl.querySelector('.line.active')?.classList.remove('active');
    const li = lineEls[i];
    const btn = li?.querySelector('.line');
    if (btn) {
      btn.classList.add('active');
      const box = listEl.getBoundingClientRect();
      const r = li.getBoundingClientRect();
      if (r.top < box.top || r.bottom > box.bottom) listEl.scrollTo({ top: li.offsetTop - listEl.offsetTop - 40, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    }
  }

  if (meta.transcript) renderReady();
  else renderStart();

  return {
    el: root,
    setActive,
    generate: start,
    destroy: () => { disposed = true; job?.cancel(); },
  };
}
