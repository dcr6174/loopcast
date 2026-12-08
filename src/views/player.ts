// Player page: playback, rename, delete, download, trim, transcript and captions.
import { chooseMime } from '../capture';
import { deleteRecording, getBlob, getMeta, saveNewRecording, screenKey, updateMeta, type Meta } from '../db';
import { clear, confirmDialog, h, openModal, toast, announce } from '../dom';
import { icon } from '../icons';
import { formatDuration, formatPrecise, formatSize } from '../lib/format';
import { CAPTION_LANGUAGES, captionLanguage } from '../models';
import { normalizeCues, trimCues } from '../lib/subtitles';
import { activeSegmentIndex } from '../lib/search';
import { isTypingTarget, resolveShortcut, SPEEDS, stepSpeed } from '../lib/shortcuts';
import { clampRange, isFullRange, moveEnd, moveStart, rangeLength, snap, timeToPercent, xToTime, type Range } from '../lib/trim';
import { makeThumb, fixDuration, makeVideo, reencodeRange } from '../media';
import { loadPrefs, savePrefs } from '../prefs';
import { downloadMenu } from './downloadMenu';
import { createTranscriptPanel } from './transcriptPanel';
import { showShortcuts } from './shortcutsDialog';

export async function renderPlayer(root: HTMLElement, id: string, goHome: () => void, autoCaptions = false): Promise<() => void> {
  clear(root);
  const meta = await getMeta(id);
  const blob = meta && meta.status === 'ready' ? await getBlob(id) : undefined;
  if (!meta || !blob) {
    root.append(
      h('section', { class: 'page narrow' }, h('div', { class: 'empty' }, icon('film', 32), h('h2', null, 'Recording not found'), h('p', null, 'It may have been deleted, or it was saved in a different browser.'), h('button', { class: 'btn primary', type: 'button', onclick: goHome }, 'Back to your recordings'))),
    );
    return () => undefined;
  }

  const { video, url } = makeVideo(blob);
  video.className = 'video';
  video.setAttribute('aria-label', meta.title);
  video.disablePictureInPicture = false;
  let disposed = false;
  let trim: Range = { start: 0, end: meta.duration };
  let trimMode = false;
  let repairAbort: AbortController | undefined;
  let encodeAbort: AbortController | undefined;

  const dur = () => (Number.isFinite(video.duration) && video.duration > 0 ? video.duration : meta.duration);

  // ---- Header ---------------------------------------------------------------------------
  const titleInput = h('input', { class: 'title-input', id: 'title-input', value: meta.title, 'aria-label': 'Recording title', maxlength: '120', spellcheck: 'false' });
  const commitTitle = async () => {
    const v = titleInput.value.trim();
    if (!v) {
      titleInput.value = meta.title;
      return;
    }
    if (v === meta.title) return;
    meta.title = v;
    await updateMeta(meta.id, { title: v });
    video.setAttribute('aria-label', v);
    toast('Renamed.');
  };
  titleInput.addEventListener('blur', () => void commitTitle());
  titleInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') titleInput.blur();
    if (e.key === 'Escape') {
      titleInput.value = meta.title;
      titleInput.blur();
      e.stopPropagation();
    }
  });
  const del = h('button', { class: 'btn ghost danger-text', type: 'button', id: 'delete-btn' }, icon('trash', 18), h('span', null, 'Delete'));
  del.addEventListener('click', async () => {
    if (!(await confirmDialog({ title: 'Delete this recording?', message: `“${meta.title}” will be removed from this browser. This cannot be undone.`, confirm: 'Delete', danger: true }))) return;
    await deleteRecording(meta.id);
    toast('Recording deleted.');
    goHome();
  });
  const dl = downloadMenu({ getMeta: () => meta, getTrim: () => (trimMode && !isFullRange(trim, dur()) ? trim : undefined), variant: 'primary' });
  const back = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Back to your recordings', onclick: goHome }, icon('back', 20));
  const head = h('header', { class: 'page-head' }, back, h('div', { class: 'title-wrap' }, titleInput, h('p', { class: 'sub', id: 'subtitle' })), h('div', { class: 'head-actions' }, del, dl));
  const paintSub = () => {
    head.querySelector('#subtitle')!.textContent = `${formatDuration(meta.duration)} · ${formatSize(meta.size)} · ${meta.width}×${meta.height}${meta.hasCamera ? ' · camera' : ''}${meta.hasAudio ? '' : ' · no audio'}`;
  };
  paintSub();

  // ---- Video + controls -----------------------------------------------------------------
  const caption = h('div', { class: 'caption', hidden: true, 'aria-hidden': 'true' });
  const bigPlay = h('button', { class: 'big-play', type: 'button', 'aria-label': 'Play' }, icon('play', 32));
  const wrap = h('div', { class: 'video-wrap' }, video, caption, bigPlay);

  const playBtn = h('button', { class: 'ctl', type: 'button', 'aria-label': 'Play', title: 'Play (Space)' }, icon('play', 20));
  const timeEl = h('span', { class: 'time' }, `0:00 / ${formatDuration(meta.duration)}`);
  const playhead = h('div', { class: 'playhead' });
  const fill = h('div', { class: 'fill' });
  const trimBand = h('div', { class: 'trim-band', hidden: true });
  const startH = h('button', { class: 'handle start', type: 'button', role: 'slider', 'aria-label': 'Trim start', hidden: true });
  const endH = h('button', { class: 'handle end', type: 'button', role: 'slider', 'aria-label': 'Trim end', hidden: true });
  const track = h('div', { class: 'track' }, fill, trimBand);
  const timeline = h('div', { class: 'timeline', role: 'slider', tabindex: '0', 'aria-label': 'Seek', 'aria-valuemin': '0' }, track, playhead, startH, endH);
  const speed = h('select', { class: 'select compact', id: 'speed', 'aria-label': 'Playback speed' });
  for (const s of SPEEDS) speed.append(h('option', { value: String(s) }, `${s}×`));
  speed.value = '1';
  const ccBtn = h('button', { class: 'ctl', type: 'button', 'aria-label': 'Captions', 'aria-pressed': 'false', title: 'Captions (C)', id: 'cc-btn' }, icon('captions', 20));
  const muteBtn = h('button', { class: 'ctl', type: 'button', 'aria-label': 'Mute', title: 'Mute (M)' }, icon('volume', 20));
  const fsBtn = h('button', { class: 'ctl', type: 'button', 'aria-label': 'Full screen', title: 'Full screen (F)' }, icon('maximize', 20));
  const controls = h('div', { class: 'controls' }, playBtn, timeEl, timeline, speed, ccBtn, muteBtn, fsBtn);

  const paintPlay = () => {
    const playing = !video.paused;
    playBtn.replaceChildren(icon(playing ? 'pause' : 'play', 20));
    playBtn.setAttribute('aria-label', playing ? 'Pause' : 'Play');
    bigPlay.hidden = playing || video.currentTime > 0.05;
  };
  const paintTime = () => {
    const d = dur();
    const t = Math.min(video.currentTime, d);
    timeEl.textContent = `${formatDuration(t)} / ${formatDuration(d)}`;
    const pct = timeToPercent(t, d);
    playhead.style.transform = `translateX(${(pct / 100) * timeline.clientWidth}px)`;
    fill.style.transform = `scaleX(${pct / 100})`;
    timeline.setAttribute('aria-valuemax', String(Math.round(d)));
    timeline.setAttribute('aria-valuenow', String(Math.round(t)));
    timeline.setAttribute('aria-valuetext', `${formatDuration(t)} of ${formatDuration(d)}`);
  };
  const paintTrim = () => {
    const d = dur();
    trimBand.hidden = startH.hidden = endH.hidden = !trimMode;
    if (!trimMode) return;
    const w = timeline.clientWidth;
    const a = (timeToPercent(trim.start, d) / 100) * w;
    const b = (timeToPercent(trim.end, d) / 100) * w;
    trimBand.style.transform = `translateX(${a}px)`;
    trimBand.style.width = `${Math.max(0, b - a)}px`;
    startH.style.transform = `translateX(${a}px)`;
    endH.style.transform = `translateX(${b}px)`;
    for (const [el, v] of [[startH, trim.start], [endH, trim.end]] as const) {
      el.setAttribute('aria-valuemin', '0');
      el.setAttribute('aria-valuemax', String(Math.round(d * 10) / 10));
      el.setAttribute('aria-valuenow', String(Math.round(v * 10) / 10));
      el.setAttribute('aria-valuetext', formatPrecise(v));
    }
    paintTrimInfo();
  };

  const seek = (t: number) => {
    video.currentTime = Math.max(0, Math.min(dur(), t));
    paintTime();
  };
  const toggle = () => (video.paused ? void video.play().catch(() => undefined) : video.pause());

  playBtn.addEventListener('click', toggle);
  bigPlay.addEventListener('click', toggle);
  video.addEventListener('click', toggle);
  video.addEventListener('play', paintPlay);
  video.addEventListener('pause', paintPlay);
  video.addEventListener('ended', paintPlay);
  video.addEventListener('timeupdate', () => {
    paintTime();
    paintCaption();
    if (previewEnd !== undefined && video.currentTime >= previewEnd) {
      video.pause();
      previewEnd = undefined;
    }
  });
  video.addEventListener('seeked', () => {
    paintTime();
    paintCaption();
    paintPlay();
  });
  let previewEnd: number | undefined;

  let scrubbing = false;
  const timeFromPointer = (e: PointerEvent) => {
    const r = track.getBoundingClientRect();
    return xToTime(e.clientX - r.left, r.width, dur());
  };
  timeline.addEventListener('pointerdown', (e) => {
    if ((e.target as HTMLElement).classList.contains('handle')) return;
    scrubbing = true;
    timeline.setPointerCapture(e.pointerId);
    seek(timeFromPointer(e));
  });
  timeline.addEventListener('pointermove', (e) => scrubbing && seek(timeFromPointer(e)));
  timeline.addEventListener('pointerup', () => (scrubbing = false));
  timeline.addEventListener('pointercancel', () => (scrubbing = false));
  timeline.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? 10 : 5;
    if (e.key === 'ArrowLeft') seek(video.currentTime - step);
    else if (e.key === 'ArrowRight') seek(video.currentTime + step);
    else if (e.key === 'Home') seek(0);
    else if (e.key === 'End') seek(dur());
    else return;
    e.preventDefault();
    e.stopPropagation();
  });

  const bindHandle = (el: HTMLElement, which: 'start' | 'end') => {
    let dragging = false;
    const apply = (t: number) => {
      const s = snap(t);
      trim = which === 'start' ? moveStart(trim, s, dur()) : moveEnd(trim, s, dur());
      paintTrim();
      seek(which === 'start' ? trim.start : trim.end);
    };
    el.addEventListener('pointerdown', (e) => {
      dragging = true;
      el.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    el.addEventListener('pointermove', (e) => dragging && apply(timeFromPointer(e)));
    el.addEventListener('pointerup', () => (dragging = false));
    el.addEventListener('keydown', (e) => {
      const step = e.shiftKey ? 1 : 0.1;
      const cur = which === 'start' ? trim.start : trim.end;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') apply(cur - step);
      else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') apply(cur + step);
      else return;
      e.preventDefault();
      e.stopPropagation();
    });
  };
  bindHandle(startH, 'start');
  bindHandle(endH, 'end');

  speed.addEventListener('change', () => (video.playbackRate = Number(speed.value)));
  const setSpeed = (s: number) => {
    video.playbackRate = s;
    speed.value = String(s);
    announce(`Speed ${s}×`);
  };
  muteBtn.addEventListener('click', () => {
    video.muted = !video.muted;
    muteBtn.replaceChildren(icon(video.muted ? 'mute' : 'volume', 20));
    muteBtn.setAttribute('aria-label', video.muted ? 'Unmute' : 'Mute');
  });
  const fullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void wrap.requestFullscreen?.().catch(() => undefined);
  };
  fsBtn.addEventListener('click', fullscreen);
  if (!meta.hasAudio) {
    muteBtn.disabled = true;
    muteBtn.title = 'This recording has no audio';
  }

  // ---- Captions -------------------------------------------------------------------------
  let captionsOn = loadPrefs().captions;
  const captionTracks = new Map<string, TextTrack>();
  let nativeCaptions: TextTrack | undefined;
  let loadedTranscript: typeof meta.transcript;
  const paintCaption = () => {
    const segs = meta.transcript?.segments;
    const idx = segs ? activeSegmentIndex(segs, video.currentTime) : -1;
    if (tpanel) tpanel.setActive(idx);
    const show = !nativeCaptions && captionsOn && !!segs && idx >= 0;
    caption.hidden = !show;
    if (show) {
      const text = segs![idx].text;
      if (caption.textContent !== text) caption.textContent = text;
    }
  };
  const paintCC = () => {
    const has = !!meta.transcript?.segments.length;
    if (has && typeof VTTCue === 'function') {
      const language = captionLanguage(meta.transcript?.language);
      if (nativeCaptions?.language !== language) {
        if (nativeCaptions) {
          for (const cue of Array.from(nativeCaptions.cues ?? [])) nativeCaptions.removeCue(cue);
          nativeCaptions.mode = 'disabled';
        }
        nativeCaptions = captionTracks.get(language) ?? video.addTextTrack('captions', CAPTION_LANGUAGES[language], language);
        captionTracks.set(language, nativeCaptions);
      }
      if (loadedTranscript !== meta.transcript) {
        nativeCaptions.mode = 'hidden';
        for (const cue of Array.from(nativeCaptions.cues ?? [])) nativeCaptions.removeCue(cue);
        for (const s of normalizeCues(meta.transcript?.segments ?? [])) {
          nativeCaptions.addCue(new VTTCue(s.start, s.end, s.text.replace(/&/g, '&amp;').replace(/</g, '&lt;')));
        }
        loadedTranscript = meta.transcript;
      }
      nativeCaptions.mode = captionsOn ? 'showing' : 'disabled';
    } else if (nativeCaptions) nativeCaptions.mode = 'disabled';
    ccBtn.disabled = !has && !meta.hasAudio;
    ccBtn.setAttribute('aria-pressed', String(has && captionsOn));
    ccBtn.title = has ? 'Captions (C)' : meta.hasAudio ? 'Set up subtitles' : 'No audio in this recording';
  };
  const toggleCaptions = () => {
    if (!meta.transcript?.segments.length) {
      if (!meta.hasAudio) return;
      showTab('transcript');
      captionsOn = true;
      const control = tpanel.el.querySelector<HTMLElement>('#transcribe-btn, #transcribe-cancel, #redo-btn');
      control?.focus();
      control?.scrollIntoView({ block: 'nearest' });
      return;
    }
    captionsOn = !captionsOn;
    const p = loadPrefs();
    p.captions = captionsOn;
    savePrefs(p);
    paintCC();
    paintCaption();
    announce(captionsOn ? 'Captions on' : 'Captions off');
  };
  ccBtn.addEventListener('click', toggleCaptions);

  // ---- Side panel -----------------------------------------------------------------------
  const tpanel = createTranscriptPanel(meta, {
    onSeek: (t) => {
      seek(t);
      void video.play().catch(() => undefined);
    },
    onChange: () => {
      paintCC();
      paintCaption();
    },
  });
  paintCC();
  if (autoCaptions && meta.hasAudio && !meta.transcript) void tpanel.generate();

  // Trim panel
  const startOut = h('output', { class: 'tval', id: 'trim-start' });
  const endOut = h('output', { class: 'tval', id: 'trim-end' });
  const lenOut = h('output', { class: 'tval', id: 'trim-len' });
  const trimMsg = h('p', { class: 'hint', id: 'trim-msg', 'aria-live': 'polite' });
  const progress = h('div', { class: 'progress', role: 'progressbar', 'aria-label': 'Saving progress', hidden: true }, h('span'));
  const saveBtn = h('button', { class: 'btn primary', type: 'button', id: 'save-trim' }, icon('scissors', 18), 'Save trimmed copy');
  const cancelBtn = h('button', { class: 'btn ghost', type: 'button', id: 'cancel-trim', hidden: true }, 'Cancel');
  const setIn = h('button', { class: 'btn secondary sm', type: 'button', id: 'set-in' }, 'Start here');
  const setOut = h('button', { class: 'btn secondary sm', type: 'button', id: 'set-out' }, 'End here');
  const previewBtn = h('button', { class: 'btn ghost sm', type: 'button', id: 'preview-trim' }, icon('play', 16), 'Preview');
  const resetBtn = h('button', { class: 'btn ghost sm', type: 'button', id: 'reset-trim' }, 'Reset');
  const trimPanel = h(
    'div',
    { class: 'trimpanel' },
    h('p', { class: 'lead' }, 'Drag the handles on the timeline, or move the playhead and use the buttons.'),
    h('dl', { class: 'trimvals' }, h('div', null, h('dt', null, 'Start'), h('dd', null, startOut)), h('div', null, h('dt', null, 'End'), h('dd', null, endOut)), h('div', null, h('dt', null, 'Length'), h('dd', null, lenOut))),
    h('div', { class: 'trimbtns' }, setIn, setOut, previewBtn, resetBtn),
    h('p', { class: 'note' }, 'Saving creates a new recording from the selected range. Your original stays in the library.'),
    progress,
    trimMsg,
    h('div', { class: 'trimbtns' }, saveBtn, cancelBtn),
  );
  function paintTrimInfo() {
    startOut.textContent = formatPrecise(trim.start);
    endOut.textContent = formatPrecise(trim.end);
    lenOut.textContent = formatPrecise(rangeLength(trim));
    const full = isFullRange(trim, dur());
    saveBtn.disabled = full || !!encodeAbort;
    if (full && !encodeAbort) trimMsg.textContent = 'Select a shorter range to save a copy.';
    else if (!encodeAbort && !trimMsg.querySelector('a')) trimMsg.textContent = '';
  }
  setIn.addEventListener('click', () => setTrimEdge('start'));
  setOut.addEventListener('click', () => setTrimEdge('end'));
  function setTrimEdge(which: 'start' | 'end') {
    if (!trimMode) showTab('trim');
    trim = which === 'start' ? moveStart(trim, snap(video.currentTime), dur()) : moveEnd(trim, snap(video.currentTime), dur());
    paintTrim();
  }
  resetBtn.addEventListener('click', () => {
    trim = { start: 0, end: dur() };
    paintTrim();
  });
  previewBtn.addEventListener('click', () => {
    seek(trim.start);
    previewEnd = trim.end;
    void video.play().catch(() => undefined);
  });
  cancelBtn.addEventListener('click', () => encodeAbort?.abort());
  saveBtn.addEventListener('click', async () => {
    const range = clampRange(trim, dur());
    video.pause();
    encodeAbort = new AbortController();
    saveBtn.disabled = true;
    cancelBtn.hidden = false;
    progress.hidden = false;
    const bar = progress.firstElementChild as HTMLElement;
    trimMsg.textContent = 'Re-encoding the selected part. Keep this tab open.';
    try {
      const mime = chooseMime()?.mime ?? meta.mime;
      const clean = meta.screenBytes ? await getBlob(screenKey(meta.id)) : undefined;
      if (meta.screenBytes && !clean) throw new Error('The camera-free version is missing from storage.');
      const signal = encodeAbort.signal;
      const encode = (source: Blob, pass: number) => reencodeRange(source, {
        start: range.start,
        end: range.end,
        mime,
        video: true,
        hasAudio: meta.hasAudio,
        timingRepaired: meta.timingRepaired,
        sourceMime: meta.mime,
        signal,
        onProgress: (f) => {
          f = (pass + f) / (clean ? 2 : 1);
          bar.style.transform = `scaleX(${Math.max(0.02, f)})`;
          progress.setAttribute('aria-valuenow', String(Math.round(f * 100)));
        },
      });
      const out = await encode(blob, 0);
      const cleanOut = clean ? await encode(clean, 1) : undefined;
      const newId = crypto.randomUUID();
      const now = Date.now();
      const thumb = await makeThumb(out, mime);
      const copy: Meta = { ...meta, id: newId, title: `${meta.title} (trimmed)`, createdAt: now, updatedAt: now, mime: out.type, duration: Math.round(rangeLength(range) * 10) / 10, size: out.size, thumb, transcript: meta.transcript ? { ...meta.transcript, segments: trimCues(meta.transcript.segments, range.start, range.end) } : undefined, status: 'ready', chunks: 0 };
      await saveNewRecording(copy, out, cleanOut);
      trimMsg.replaceChildren('Saved a trimmed copy to your library. ', h('a', { href: `#/r/${newId}`, id: 'open-copy' }, 'Open the copy'));
      toast('Trimmed copy saved.');
    } catch (err) {
      const e = err as Error;
      trimMsg.textContent = e.name === 'AbortError' ? 'Cancelled. Nothing was saved.' : `Could not save the copy: ${e.message}`;
    } finally {
      encodeAbort = undefined;
      cancelBtn.hidden = true;
      progress.hidden = true;
      bar.style.transform = 'scaleX(0)';
      if (!disposed) paintTrimInfo();
    }
  });

  const tabT = h('button', { class: 'tab', type: 'button', role: 'tab', id: 'tab-transcript', 'aria-controls': 'panel-transcript', 'aria-selected': 'true' }, icon('captions', 18), 'Transcript');
  const tabR = h('button', { class: 'tab', type: 'button', role: 'tab', id: 'tab-trim', 'aria-controls': 'panel-trim', 'aria-selected': 'false' }, icon('scissors', 18), 'Trim');
  const panelT = h('div', { role: 'tabpanel', id: 'panel-transcript', 'aria-labelledby': 'tab-transcript', class: 'panel' }, tpanel.el);
  const panelR = h('div', { role: 'tabpanel', id: 'panel-trim', 'aria-labelledby': 'tab-trim', class: 'panel', hidden: true }, trimPanel);
  function showTab(which: 'transcript' | 'trim') {
    trimMode = which === 'trim';
    tabT.setAttribute('aria-selected', String(!trimMode));
    tabR.setAttribute('aria-selected', String(trimMode));
    panelT.hidden = trimMode;
    panelR.hidden = !trimMode;
    timeline.classList.toggle('trimming', trimMode);
    paintTrim();
  }
  tabT.addEventListener('click', () => showTab('transcript'));
  tabR.addEventListener('click', () => showTab('trim'));
  const tabs = h('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Tools' }, tabT, tabR);
  const kbd = h('button', { class: 'btn ghost sm', type: 'button', onclick: () => showShortcuts('player') }, icon('keyboard', 16), 'Keyboard shortcuts');

  const under = h('div', { class: 'under' }, kbd);
  if (meta.hasAudio && !meta.timingRepaired) {
    const repair = h('button', { class: 'btn ghost sm', type: 'button', title: 'Save a copy with the audio aligned to its recorded timestamps' }, 'Repair audio sync');
    under.prepend(repair);
    repair.addEventListener('click', async () => {
      if (repairAbort) return;
      repairAbort = new AbortController();
      const { signal } = repairAbort;
      repair.disabled = true;
      repair.textContent = 'Repairing…';
      video.pause();
      try {
        const { repairRecordingAudio, retimeCues } = await import('../timedMedia');
        const clean = meta.screenBytes ? await getBlob(screenKey(id)) : undefined;
        if (meta.screenBytes && !clean) throw new Error('The camera-free version is missing.');
        const fixed = await repairRecordingAudio(blob, clean, signal, f => { repair.textContent = `Repairing ${Math.round(f * 100)}%`; });
        signal.throwIfAborted();
        const latest = await getMeta(id);
        if (!latest) throw new Error('The original recording is missing.');
        const now = Date.now();
        const copy: Meta = { ...latest, id: crypto.randomUUID(), title: `${latest.title} (sync repaired)`,
          createdAt: now, updatedAt: now, mime: fixed.blob.type, duration: fixed.duration, timingRepaired: true, chunks: 0,
          transcript: latest.transcript && { ...latest.transcript, segments: retimeCues(latest.transcript.segments, fixed.changes, fixed.duration) } };
        signal.throwIfAborted();
        await saveNewRecording(copy, fixed.blob, fixed.screen);
        if (!disposed) {
          location.hash = `#/r/${copy.id}`;
          toast('Opened the repaired copy. Your original is in the library.');
        }
      } catch (error) {
        if (!signal.aborted) toast(`Could not repair this recording. ${(error as Error).message}`, 'error', 9000);
      } finally {
        repairAbort = undefined;
        repair.textContent = 'Repair audio sync';
        repair.disabled = false;
      }
    });
  }

  root.append(h('section', { class: 'page player' }, head, h('div', { class: 'player-grid' }, h('div', { class: 'stage-col' }, wrap, controls, under), h('aside', { class: 'side', 'aria-label': 'Tools' }, tabs, panelT, panelR))));

  // ---- Keyboard -------------------------------------------------------------------------
  const onKey = (e: KeyboardEvent) => {
    if (document.querySelector('dialog[open]')) return;
    const el = e.target as HTMLElement | null;
    if (isTypingTarget(el?.tagName, !!el?.isContentEditable)) return;
    if (el instanceof HTMLButtonElement && (e.key === ' ' || e.key === 'Enter')) return;
    const a = resolveShortcut('player', { key: e.key, shift: e.shiftKey, ctrl: e.ctrlKey, alt: e.altKey, meta: e.metaKey });
    if (!a) return;
    e.preventDefault();
    switch (a) {
      case 'play': toggle(); break;
      case 'back5': seek(video.currentTime - 5); break;
      case 'fwd5': seek(video.currentTime + 5); break;
      case 'back1': seek(video.currentTime - 1); break;
      case 'fwd1': seek(video.currentTime + 1); break;
      case 'slower': setSpeed(stepSpeed(video.playbackRate, -1)); break;
      case 'faster': setSpeed(stepSpeed(video.playbackRate, 1)); break;
      case 'setIn': setTrimEdge('start'); break;
      case 'setOut': setTrimEdge('end'); break;
      case 'captions': toggleCaptions(); break;
      case 'mute': muteBtn.click(); break;
      case 'fullscreen': fullscreen(); break;
      case 'home': if (!document.fullscreenElement) goHome(); break;
      case 'help': showShortcuts('player'); break;
    }
  };
  document.addEventListener('keydown', onKey);
  const onResize = () => {
    paintTime();
    paintTrim();
  };
  window.addEventListener('resize', onResize);

  // Make the duration finite (webm from MediaRecorder has none) and settle the layout.
  void fixDuration(video, meta.mime)
    .then(() => {
      if (disposed) return;
      trim = { start: 0, end: dur() };
      paintTime();
      paintTrim();
      paintPlay();
    })
    .catch(() => toast('This recording could not be opened for playback. You can still download it.', 'error', 8000));
  requestAnimationFrame(() => {
    paintTime();
    paintPlay();
  });
  video.playbackRate = 1;

  return () => {
    disposed = true;
    repairAbort?.abort();
    encodeAbort?.abort();
    tpanel.destroy();
    document.removeEventListener('keydown', onKey);
    window.removeEventListener('resize', onResize);
    video.pause();
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
    if (document.fullscreenElement) void document.exitFullscreen();
  };
}
