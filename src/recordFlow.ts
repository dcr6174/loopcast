// Orchestrates one recording: setup sheet -> share picker -> countdown -> recording -> saved.
import { CaptureError, CaptureSession, type EndReason } from './capture';
import { toast, h } from './dom';
import { formatDuration } from './lib/format';
import { resolveShortcut, isTypingTarget } from './lib/shortcuts';
import { loadPrefs } from './prefs';
import { RecordingBar } from './recordingBar';
import { openSetup, type SetupResult } from './views/setup';
import { stopStream } from './devices';
import { isStorageAvailable, requestPersistence } from './db';
import { acquireOwnership, type Release } from './ownership';

let active = false;
export const isRecordingActive = () => active;

export interface FlowResult {
  id?: string;
  autoCaptions?: boolean;
}

function countdownOverlay(seconds: number, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve(false);
    const num = h('div', { class: 'count-num', 'aria-hidden': 'true' });
    const cancel = h('button', { class: 'btn ghost', type: 'button' }, 'Cancel');
    const overlay = h(
      'div',
      { class: 'countdown', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Recording starts soon' },
      h('div', { class: 'count-ring', 'aria-hidden': 'true' }),
      num,
      h('p', { class: 'count-hint' }, 'Recording starts in a moment'),
      cancel,
    );
    document.body.append(overlay);
    cancel.focus();
    let n = seconds;
    const finish = (ok: boolean) => {
      clearInterval(timer);
      signal.removeEventListener('abort', abort);
      document.removeEventListener('keydown', onKey, true);
      overlay.remove();
      resolve(ok);
    };
    const show = () => {
      const span = h('span', { class: 'count-digit' }, String(n));
      num.replaceChildren(span);
      overlay.setAttribute('aria-label', `Recording starts in ${n}`);
    };
    const timer = window.setInterval(() => {
      n--;
      if (n <= 0) return finish(true);
      show();
    }, 1000);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        finish(false);
      }
    };
    document.addEventListener('keydown', onKey, true);
    const abort = () => finish(false);
    signal.addEventListener('abort', abort, { once: true });
    cancel.addEventListener('click', abort);
    show();
  });
}

const endMessages: Partial<Record<EndReason, string>> = {
  'sharing-ended': 'Sharing stopped, so the recording was saved.',
  'storage-full': 'Your device ran out of storage. What was recorded so far has been saved. Delete some recordings to free up space.',
  error: 'The recording stopped unexpectedly. What was recorded so far has been saved.',
};

/** Runs the whole flow. Resolves with the saved recording id (or undefined when cancelled). */
export async function runRecordFlow(): Promise<FlowResult> {
  if (active) return {};
  active = true;
  try {
    if (!(await isStorageAvailable())) {
      toast('Loopcast cannot store recordings in this browser. Open a normal window with site storage enabled.', 'error', 9000);
      return {};
    }
    const setup = await openSetup(loadPrefs());
    return setup ? await record(setup) : {};
  } catch (err) {
    toast((err as Error).message || 'Recording setup could not open.', 'error', 9000);
    return {};
  } finally {
    active = false;
  }
}

async function record(setup: SetupResult): Promise<FlowResult> {
  const { prefs } = setup;
  let release: Release | undefined;
  let bar: RecordingBar | undefined;
  let session: CaptureSession | undefined;
  const origTitle = document.title;
  const background = document.querySelectorAll<HTMLElement>('header.top, main, footer.foot');
  background.forEach((el) => { el.inert = true; });
  const cleanup = () => {
    bar?.destroy();
    background.forEach((el) => { el.inert = false; });
    document.body.classList.remove('is-recording');
    document.title = origTitle;
    window.removeEventListener('beforeunload', guard);
    document.removeEventListener('keydown', onKey);
  };
  const guard = (e: BeforeUnloadEvent) => {
    e.preventDefault();
    e.returnValue = '';
  };
  const beforeStart = new AbortController();
  let stopping = false;
  const finishRecording = async (reason?: EndReason, message?: string): Promise<FlowResult> => {
    if (!session) return {};
    try {
      bar?.saving();
      const meta = await session.stop();
      const stopped = reason && reason !== 'user' ? message ?? endMessages[reason] : undefined;
      const notice = [stopped, session.timingNotice].filter(Boolean).join(' ');
      if (notice) toast(notice, reason === 'storage-full' || reason === 'error' ? 'error' : 'info', 8000);
      return { id: meta?.id, autoCaptions: prefs.autoCaptions };
    } catch (err) {
      toast((err as Error).message || 'Saving failed.', 'error', 9000);
      return {};
    }
  };
  const toggle = () => {
    if (!session || stopping) return;
    if (session.state === 'recording') session.pause();
    else if (session.state === 'paused') session.resume();
    bar?.update(session.elapsed, session.state === 'paused');
    document.title = `${session.state === 'paused' ? 'Paused' : 'Recording'} ${formatDuration(session.elapsed)} - Loopcast`;
  };
  let resolveDone!: (r: FlowResult) => void;
  const done = new Promise<FlowResult>((r) => (resolveDone = r));
  const stopNow = (reason?: EndReason, message?: string) => {
    if (stopping || !session) return;
    if (session.state !== 'recording' && session.state !== 'paused') {
      beforeStart.abort();
      return;
    }
    stopping = true;
    void finishRecording(reason, message).then(resolveDone);
  };
  const onKey = (e: KeyboardEvent) => {
    const el = e.target as HTMLElement | null;
    if (isTypingTarget(el?.tagName, !!el?.isContentEditable)) return;
    if (el instanceof HTMLButtonElement && e.key === ' ') return; // let a focused button handle Space
    const a = resolveShortcut('recording', { key: e.key, shift: e.shiftKey, ctrl: e.ctrlKey, alt: e.altKey, meta: e.metaKey });
    if (a === 'pause') {
      e.preventDefault();
      toggle();
    } else if (a === 'stop') {
      e.preventDefault();
      stopNow('user');
    }
  };

  try {
    release = await acquireOwnership();
    if (!release) throw new Error('Another Loopcast tab is recording or recovering. Stop it there before starting a new recording.');
    session = new CaptureSession(
      setup.display,
      {
        systemAudio: prefs.systemAudio,
        quality: prefs.quality,
        fps60: prefs.fps60,
        syncMs: prefs.syncMs,
        micStream: setup.micStream,
        camStream: setup.camStream,
        bubble: prefs.bubble,
      },
      {
        onTick: (t) => {
          bar?.update(t, false);
          document.title = `Recording ${formatDuration(t)} - Loopcast`;
        },
        onAutoStop: (reason, message) => stopNow(reason, message),
      },
    );
    await session.prepare();
    for (const n of session.notices) toast(n, 'info', 9000);
    void requestPersistence();

    if (prefs.countdown) {
      const ok = await countdownOverlay(3, beforeStart.signal);
      if (!ok || session.autoStopReason) {
        await session.cancel();
        if (session.autoStopReason) toast('Sharing ended before recording started.');
        return {};
      }
    }
    await session.start();
    document.body.classList.add('is-recording');
    window.addEventListener('beforeunload', guard);
    document.addEventListener('keydown', onKey);
    bar = new RecordingBar({ onToggle: toggle, onPen: () => session?.openPen(), onStop: () => stopNow('user'), onKey });
    bar.mountInPage();
    if (prefs.floatingBar) void bar.popOut();
    return await done;
  } catch (err) {
    stopStream(setup.display);
    stopStream(setup.micStream);
    stopStream(setup.camStream);
    if (session) await session.cancel().catch(() => undefined);
    const msg = err instanceof CaptureError ? err.message : `Recording could not start: ${(err as Error).message}`;
    toast(msg, 'error', 9000);
    return {};
  } finally {
    try { cleanup(); } finally { release?.(); }
  }
}
