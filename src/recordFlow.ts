// Orchestrates one recording: setup sheet -> share picker -> countdown -> recording -> saved.
import { CaptureError, CaptureSession, type EndReason } from './capture';
import { toast, h } from './dom';
import { formatDuration } from './lib/format';
import { resolveShortcut, isTypingTarget } from './lib/shortcuts';
import { loadPrefs } from './prefs';
import { RecordingBar } from './recordingBar';
import { openSetup } from './views/setup';
import { stopStream } from './devices';
import { isStorageAvailable, requestPersistence } from './db';

let active = false;
export const isRecordingActive = () => active;

export interface FlowResult {
  id?: string;
}

function countdownOverlay(seconds: number, signal: { cancelled: boolean }): Promise<boolean> {
  return new Promise((resolve) => {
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
      if (signal.cancelled) return finish(false);
      n--;
      if (n <= 0) return finish(true);
      show();
    }, 1000);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        signal.cancelled = true;
        finish(false);
      }
    };
    document.addEventListener('keydown', onKey, true);
    cancel.addEventListener('click', () => {
      signal.cancelled = true;
      finish(false);
    });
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
  if (!(await isStorageAvailable())) {
    active = false;
    toast('Loopcast cannot store recordings in this browser (private mode or storage blocked). Use a normal window to record.', 'error', 9000);
    return {};
  }
  const setup = await openSetup(loadPrefs()).catch((err: unknown) => {
    toast(`Could not open recording setup: ${String(err)}`, 'error');
    return undefined;
  });
  if (!setup) {
    active = false;
    return {};
  }
  const { prefs } = setup;
  let bar: RecordingBar | undefined;
  let session: CaptureSession | undefined;
  const origTitle = document.title;
  const cleanup = () => {
    bar?.destroy();
    document.body.classList.remove('is-recording');
    document.title = origTitle;
    window.removeEventListener('beforeunload', guard);
    document.removeEventListener('keydown', onKey);
    active = false;
  };
  const guard = (e: BeforeUnloadEvent) => {
    e.preventDefault();
    e.returnValue = '';
  };
  let stopping = false;
  const finishRecording = async (reason?: EndReason, message?: string): Promise<FlowResult> => {
    if (!session || stopping) return {};
    stopping = true;
    try {
      const meta = await session.stop();
      if (reason && reason !== 'user') toast(message ?? endMessages[reason] ?? 'Recording saved.', reason === 'sharing-ended' ? 'info' : 'error', 8000);
      return { id: meta?.id };
    } catch (err) {
      toast((err as Error).message || 'Saving failed.', 'error', 9000);
      return {};
    } finally {
      cleanup();
    }
  };
  const toggle = () => {
    if (!session) return;
    if (session.state === 'recording') session.pause();
    else if (session.state === 'paused') session.resume();
    bar?.update(session.elapsed, session.state === 'paused');
    document.title = `${session.state === 'paused' ? 'Paused' : 'Recording'} ${formatDuration(session.elapsed)} - Loopcast`;
  };
  let resolveDone!: (r: FlowResult) => void;
  const done = new Promise<FlowResult>((r) => (resolveDone = r));
  const stopNow = (reason?: EndReason, message?: string) => {
    if (stopping || !session || (session.state !== 'recording' && session.state !== 'paused')) return;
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
    session = new CaptureSession(
      {
        systemAudio: prefs.systemAudio,
        quality: prefs.quality,
        fps60: prefs.fps60,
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
      const sig = { cancelled: false };
      const ok = await countdownOverlay(3, sig);
      if (!ok || session.autoStopReason) {
        await session.cancel();
        cleanup();
        return {};
      }
    }
    if (session.autoStopReason) {
      await session.cancel();
      cleanup();
      toast('Screen sharing ended before recording started.', 'info');
      return {};
    }
    await session.start();
    document.body.classList.add('is-recording');
    window.addEventListener('beforeunload', guard);
    document.addEventListener('keydown', onKey);
    bar = new RecordingBar({ onToggle: toggle, onStop: () => stopNow('user'), onKey });
    bar.mountInPage();
    if (prefs.floatingBar) void bar.popOut();
    return await done;
  } catch (err) {
    stopStream(setup.micStream);
    stopStream(setup.camStream);
    if (session) await session.cancel().catch(() => undefined);
    cleanup();
    const msg = err instanceof CaptureError ? err.message : `Recording could not start: ${(err as Error).message}`;
    toast(msg, 'error', 9000);
    return {};
  }
}
