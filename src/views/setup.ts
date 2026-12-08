// The record setup sheet.
import { announce, h, openModal } from '../dom';
import { requestDisplay } from '../capture';
import { DevicePreview, describeMediaError, getCamera, getMic, listDevices, stopStream, type DeviceOption } from '../devices';
import { icon } from '../icons';
import { bubbleRect, dragToPos, QUALITIES, type BubbleConfig, type BubbleShape, type BubbleSize, type Corner, type QualityId } from '../lib/layout';
import { savePrefs, type Prefs } from '../prefs';
import { captionLanguageControl } from './captionControls';
import { syncControl } from './syncControl';
import { pipSupported } from '../recordingBar';

export interface SetupResult {
  prefs: Prefs;
  display: MediaStream;
  micStream?: MediaStream;
  camStream?: MediaStream;
}

function switchRow(o: { id: string; iconName: Parameters<typeof icon>[0]; title: string; desc: string; checked: boolean; onChange(v: boolean): void }) {
  const input = h('input', { type: 'checkbox', role: 'switch', class: 'switch', id: o.id, checked: o.checked });
  input.addEventListener('change', () => o.onChange(input.checked));
  const row = h(
    'label',
    { class: 'row', for: o.id },
    h('span', { class: 'row-icon' }, icon(o.iconName, 20)),
    h('span', { class: 'row-text' }, h('span', { class: 'row-title' }, o.title), h('span', { class: 'row-desc' }, o.desc)),
    input,
  );
  return { row, input };
}

function segmented<T extends string>(name: string, label: string, options: { value: T; label: string; hint?: string }[], value: T, onChange: (v: T) => void) {
  const wrap = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': label });
  for (const o of options) {
    const input = h('input', { type: 'radio', name, value: o.value, checked: o.value === value, id: `${name}-${o.value}` });
    input.addEventListener('change', () => input.checked && onChange(o.value));
    wrap.append(input, h('label', { for: `${name}-${o.value}`, title: o.hint ?? '' }, o.label));
  }
  return wrap;
}

function select(id: string, label: string, options: DeviceOption[], value: string, onChange: (v: string) => void) {
  const sel = h('select', { id, class: 'select', 'aria-label': label });
  for (const o of options) sel.append(h('option', { value: o.id }, o.label));
  if (value && options.some((o) => o.id === value)) sel.value = value;
  sel.addEventListener('change', () => onChange(sel.value));
  return sel;
}

export function openSetup(initial: Prefs): Promise<SetupResult | undefined> {
  return new Promise((resolve) => {
    const prefs: Prefs = { ...initial, bubble: { ...initial.bubble, pos: { ...initial.bubble.pos } } };
    const mic = new DevicePreview();
    const cam = new DevicePreview();
    // Each session starts with optional devices off. Remember which hardware was selected.
    prefs.mic = false;
    prefs.camera = false;
    let meterCtx: AudioContext | undefined;
    let meterRaf = 0;
    let sharing = false;
    let finished = false;
    const updateStart = () => {
      start.disabled = sharing || mic.pending || cam.pending;
      start.textContent = sharing ? 'Choosing screen…' : start.disabled ? 'Waiting for device…' : 'Choose screen';
    };

    const notice = h('p', { class: 'notice', role: 'alert', hidden: true });
    const messages = new Map<string, string>();
    const showNotice = (source: 'microphone' | 'camera' | 'screen', message = '') => {
      if (message) messages.set(source, message);
      else messages.delete(source);
      notice.textContent = Array.from(messages.values()).join(' ');
      notice.hidden = messages.size === 0;
    };

    // ---- Microphone ------------------------------------------------------------------
    const micDetail = h('div', { class: 'row-detail', hidden: true });
    const meter = h('canvas', { class: 'meter', width: 480, height: 56, role: 'img', 'aria-label': 'Microphone level' });
    const micSelectHolder = h('div', { class: 'select-holder' });
    micDetail.append(micSelectHolder, meter);

    const stopMeter = () => {
      cancelAnimationFrame(meterRaf);
      meterRaf = 0;
      void meterCtx?.close().catch(() => undefined);
      meterCtx = undefined;
    };
    const startMeter = (stream: MediaStream) => {
      stopMeter();
      meterCtx = new AudioContext();
      const an = meterCtx.createAnalyser();
      an.fftSize = 512;
      meterCtx.createMediaStreamSource(stream).connect(an);
      const data = new Uint8Array(an.fftSize);
      const bars = new Array(32).fill(0) as number[];
      const g = meter.getContext('2d')!;
      const dark = matchMedia('(prefers-color-scheme: dark)').matches;
      let last = 0;
      const draw = (t: number) => {
        meterRaf = requestAnimationFrame(draw);
        if (t - last < 50) return;
        last = t;
        an.getByteTimeDomainData(data);
        let sum = 0;
        for (const v of data) sum += ((v - 128) / 128) ** 2;
        const level = Math.min(1, Math.sqrt(sum / data.length) * 3.2);
        bars.shift();
        bars.push(level);
        g.clearRect(0, 0, meter.width, meter.height);
        const bw = meter.width / bars.length;
        bars.forEach((b, i) => {
          const hgt = Math.max(4, b * meter.height);
          g.fillStyle = b > 0.85 ? '#e5484d' : dark ? 'rgba(255,255,255,0.78)' : 'rgba(20,24,35,0.7)';
          const x = i * bw + bw * 0.2;
          g.beginPath();
          g.roundRect(x, (meter.height - hgt) / 2, bw * 0.6, hgt, bw * 0.3);
          g.fill();
        });
      };
      meterRaf = requestAnimationFrame(draw);
    };

    const micRow = switchRow({ id: 'opt-mic', iconName: 'mic', title: 'Microphone', desc: 'Record your voice', checked: false, onChange: (v) => void setDevice('microphone', v) });

    // ---- Camera ----------------------------------------------------------------------
    const camDetail = h('div', { class: 'row-detail', hidden: true });
    const camSelectHolder = h('div', { class: 'select-holder' });
    const stage = h('div', { class: 'stage', role: 'group', 'aria-label': 'Camera bubble position preview' });
    const stageLabel = h('span', { class: 'stage-label', 'aria-hidden': 'true' }, 'Your recording');
    const bubbleVideo = h('video', { class: 'bubble', muted: true, playsinline: true, autoplay: true, tabindex: '0', 'aria-label': 'Camera bubble. Drag to move, or use the arrow keys.' });
    bubbleVideo.muted = true;
    stage.append(stageLabel, bubbleVideo);

    const layoutBubble = () => {
      const w = stage.clientWidth;
      const hh = stage.clientHeight;
      if (!w || !hh) return;
      const r = bubbleRect(prefs.bubble, { w, h: hh });
      bubbleVideo.style.width = `${r.w}px`;
      bubbleVideo.style.height = `${r.h}px`;
      bubbleVideo.style.left = `${r.x}px`;
      bubbleVideo.style.top = `${r.y}px`;
      bubbleVideo.style.borderRadius = prefs.bubble.shape === 'circle' ? '50%' : `${Math.round(r.h * 0.18)}px`;
      bubbleVideo.style.setProperty('--mirror', prefs.bubble.mirror ? '-1' : '1');
    };
    const observer = new ResizeObserver(layoutBubble);
    observer.observe(stage);

    const setBubble = (patch: Partial<BubbleConfig>) => {
      prefs.bubble = { ...prefs.bubble, ...patch };
      layoutBubble();
      cornerBtns.forEach(([c, b]) => b.setAttribute('aria-pressed', String(prefs.bubble.corner === c)));
    };

    let drag: { dx: number; dy: number } | undefined;
    bubbleVideo.addEventListener('pointerdown', (e) => {
      const r = bubbleVideo.getBoundingClientRect();
      drag = { dx: e.clientX - (r.left + r.width / 2), dy: e.clientY - (r.top + r.height / 2) };
      bubbleVideo.setPointerCapture(e.pointerId);
      bubbleVideo.classList.add('dragging');
      e.preventDefault();
    });
    bubbleVideo.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const s = stage.getBoundingClientRect();
      const pos = dragToPos({ x: e.clientX - drag.dx - s.left, y: e.clientY - drag.dy - s.top }, { w: s.width, h: s.height }, prefs.bubble);
      setBubble({ corner: 'custom', pos });
    });
    const endDrag = () => {
      drag = undefined;
      bubbleVideo.classList.remove('dragging');
    };
    bubbleVideo.addEventListener('pointerup', endDrag);
    bubbleVideo.addEventListener('pointercancel', endDrag);
    bubbleVideo.addEventListener('keydown', (e) => {
      const step = 0.03;
      const d: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
      const m = d[e.key];
      if (!m) return;
      e.preventDefault();
      const s = stage.getBoundingClientRect();
      const cur = bubbleRect(prefs.bubble, { w: s.width, h: s.height });
      const pos = dragToPos({ x: cur.x + cur.w / 2 + m[0] * s.width, y: cur.y + cur.h / 2 + m[1] * s.height }, { w: s.width, h: s.height }, prefs.bubble);
      setBubble({ corner: 'custom', pos });
    });

    const cornerLabels: Record<Corner, string> = { tl: 'Top left', tr: 'Top right', bl: 'Bottom left', br: 'Bottom right' };
    const cornerBtns = (['tl', 'tr', 'bl', 'br'] as Corner[]).map((c) => {
      const b = h('button', { type: 'button', class: `corner ${c}`, 'aria-label': `Camera in ${cornerLabels[c].toLowerCase()} corner`, 'aria-pressed': String(prefs.bubble.corner === c), title: cornerLabels[c], onclick: () => setBubble({ corner: c }) }, h('span', { 'aria-hidden': 'true' }));
      return [c, b] as [Corner, HTMLButtonElement];
    });
    const cornerPad = h('div', { class: 'corner-pad', role: 'group', 'aria-label': 'Bubble corner' }, ...cornerBtns.map(([, b]) => b));

    const mirrorInput = h('input', { type: 'checkbox', role: 'switch', class: 'switch', id: 'opt-mirror', checked: prefs.bubble.mirror });
    mirrorInput.addEventListener('change', () => setBubble({ mirror: mirrorInput.checked }));

    const bubbleControls = h(
      'div',
      { class: 'bubble-controls' },
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Corner'), cornerPad),
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Size'), segmented<BubbleSize>('bsize', 'Bubble size', [{ value: 'S', label: 'S' }, { value: 'M', label: 'M' }, { value: 'L', label: 'L' }], prefs.bubble.size, (v) => setBubble({ size: v }))),
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Shape'), segmented<BubbleShape>('bshape', 'Bubble shape', [{ value: 'circle', label: 'Circle' }, { value: 'rounded', label: 'Rounded' }], prefs.bubble.shape, (v) => setBubble({ shape: v }))),
      h('label', { class: 'field inline', for: 'opt-mirror' }, h('span', { class: 'field-label' }, 'Mirror'), mirrorInput),
    );
    camDetail.append(camSelectHolder, stage, h('p', { class: 'hint' }, 'Drag the bubble into position. You can download this recording with or without the camera.'), bubbleControls);

    const camRow = switchRow({ id: 'opt-cam', iconName: 'camera', title: 'Camera', desc: 'Show yourself in a bubble', checked: false, onChange: (v) => void setDevice('camera', v) });

    async function setDevice(kind: 'microphone' | 'camera', on: boolean) {
      showNotice(kind);
      const isMic = kind === 'microphone';
      const device = isMic ? mic : cam;
      const row = isMic ? micRow : camRow;
      const detail = isMic ? micDetail : camDetail;
      const holder = isMic ? micSelectHolder : camSelectHolder;
      const enabledKey = isMic ? 'mic' : 'camera';
      const idKey = isMic ? 'micId' : 'cameraId';
      if (isMic) stopMeter();
      else bubbleVideo.srcObject = null;
      prefs[enabledKey] = on;
      detail.hidden = !on;
      holder.replaceChildren();
      if (!on) {
        device.stop();
        updateStart();
        return;
      }
      try {
        const request = device.enable(() => (isMic ? getMic : getCamera)(prefs[idKey]));
        updateStart();
        const stream = await request;
        if (!stream || !modal.dialog.open) return;
        updateStart();
        if (isMic) startMeter(stream);
        else {
          bubbleVideo.srcObject = stream;
          void bubbleVideo.play().catch(() => undefined);
          layoutBubble();
        }
        const devices = await listDevices(isMic ? 'audioinput' : 'videoinput');
        if (device.stream !== stream || !modal.dialog.open) return;
        const currentId = stream.getTracks()[0]?.getSettings().deviceId;
        if (currentId) prefs[idKey] = currentId;
        if (devices.length) holder.append(select(isMic ? 'mic-device' : 'cam-device', isMic ? 'Microphone device' : 'Camera device', devices, prefs[idKey], (id) => {
          prefs[idKey] = id;
          void setDevice(kind, true);
        }));
        announce(isMic ? 'Microphone on' : 'Camera on');
      } catch (err) {
        if (!modal.dialog.open) return;
        row.input.checked = false;
        await setDevice(kind, false);
        showNotice(kind, describeMediaError(err, kind));
      } finally {
        updateStart();
      }
    }

    // ---- Other options ---------------------------------------------------------------
    const sysRow = switchRow({
      id: 'opt-sys',
      iconName: 'volume',
      title: 'Computer sound',
      desc: 'Tab or system audio, if your browser can share it',
      checked: prefs.systemAudio,
      onChange: (v) => (prefs.systemAudio = v),
    });

    const qualityHint = h('p', { class: 'hint', id: 'quality-hint' });
    const paintQuality = () => (qualityHint.textContent = QUALITIES.find((q) => q.id === prefs.quality)?.hint ?? '');
    paintQuality();
    const quality = segmented<QualityId>('quality', 'Quality', QUALITIES.map((q) => ({ value: q.id, label: q.label, hint: q.hint })), prefs.quality, (v) => {
      prefs.quality = v;
      paintQuality();
    });

    const fps60 = switchRow({ id: 'opt-60', iconName: 'film', title: '60 frames per second', desc: 'Smoother motion, bigger files', checked: prefs.fps60, onChange: (v) => (prefs.fps60 = v) });
    const countdown = switchRow({ id: 'opt-count', iconName: 'play', title: '3-2-1 countdown', desc: 'A moment to get ready', checked: prefs.countdown, onChange: (v) => (prefs.countdown = v) });
    const floating = pipSupported()
      ? switchRow({ id: 'opt-pip', iconName: 'popout', title: 'Floating control bar', desc: 'Pops out above other windows when allowed', checked: prefs.floatingBar, onChange: (v) => (prefs.floatingBar = v) })
      : undefined;

    const captions = switchRow({ id: 'opt-subtitles', iconName: 'captions', title: 'Automatic subtitles', desc: 'Generate after saving. Downloads a speech model on first use.', checked: prefs.autoCaptions, onChange: (v) => (prefs.autoCaptions = v) });
    const more = h(
      'details',
      { class: 'more' },
      h('summary', null, h('span', null, 'More options'), icon('chevron', 18)),
      h('div', { class: 'more-body' }, fps60.row, countdown.row, floating?.row, syncControl(prefs.syncMs, ms => { prefs.syncMs = ms; })),
    );

    const cancel = h('button', { class: 'btn ghost', type: 'button' }, 'Cancel');
    const start = h('button', { class: 'btn primary lg', type: 'button' }, 'Choose screen');
    const body = h(
      'div',
      { class: 'modal-body setup' },
      h('section', { class: 'capture-inputs' },
        h('h3', null, 'Capture sources'),
        h('div', { class: 'capture-screen' }, icon('monitor', 24), h('div', null, h('strong', null, 'Screen, window or tab'), h('small', null, 'Choose what to share in the browser picker.'))),
        sysRow.row, micRow.row, micDetail, camRow.row, camDetail),
      h('section', { class: 'capture-format' }, h('h3', null, 'Recording settings'),
        h('div', { class: 'field block' }, h('span', { class: 'field-label' }, 'Video quality'), quality, qualityHint),
        captions.row, captionLanguageControl(prefs.captionLanguage, language => { prefs.captionLanguage = language; }), more),
      notice,
      h('div', { class: 'modal-actions sticky' }, cancel, start),
    );

    const modal = openModal({
      title: 'New recording',
      body,
      className: 'sheet',
      onClose: () => {
        observer.disconnect();
        stopMeter();
        bubbleVideo.srcObject = null;
        mic.stop();
        cam.stop();
        if (!finished) resolve(undefined);
      },
    });
    cancel.addEventListener('click', modal.close);
    start.addEventListener('click', async () => {
      if (start.disabled || finished) return;
      showNotice('screen');
      sharing = true;
      updateStart();
      // Call the picker directly in the click handler, while user activation is valid.
      body.inert = true;
      try {
        const display = await requestDisplay(prefs);
        if (!modal.dialog.open) {
          stopStream(display);
          return;
        }
        finished = true;
        savePrefs(prefs);
        stopMeter();
        resolve({ prefs, display, micStream: mic.take(), camStream: cam.take() });
        modal.close();
      } catch (err) {
        if (modal.dialog.open) showNotice('screen', (err as Error).message);
      } finally {
        sharing = false;
        body.inert = false;
        updateStart();
      }
    });
    modal.dialog.addEventListener('keydown', (e) => {
      const el = e.target as HTMLElement;
      if (e.key === 'Enter' && !(el instanceof HTMLButtonElement) && !(el instanceof HTMLSelectElement) && el.tagName !== 'SUMMARY') {
        e.preventDefault();
        start.click();
      }
    });

    start.focus();
  });
}
