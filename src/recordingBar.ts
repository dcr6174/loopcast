// The discreet recording bar. Lives in a Document Picture-in-Picture window when the browser
// supports it (and allows it), otherwise it is a small pill at the bottom of the page.
import { makeH } from './dom';
import { icon } from './icons';
import { formatDuration } from './lib/format';

interface PipApi {
  requestWindow(opts?: { width?: number; height?: number }): Promise<Window>;
  window: Window | null;
}

export interface BarHandlers {
  onToggle(): void;
  onStop(): void;
  onPen(): void;
  onKey(e: KeyboardEvent): void;
}

export function pipSupported(): boolean {
  return 'documentPictureInPicture' in window;
}

export class RecordingBar {
  private doc: Document = document;
  private root!: HTMLElement;
  private timeEl!: HTMLElement;
  private toggleBtn!: HTMLButtonElement;
  private popBtn?: HTMLButtonElement;
  private pipWin?: Window;
  private paused = false;
  private destroyed = false;
  private lastText = '';

  constructor(private readonly handlers: BarHandlers) {}

  get inPip(): boolean {
    return !!this.pipWin;
  }

  mountInPage(): void {
    this.doc = document;
    this.build();
    document.body.append(this.root);
  }

  /** Needs a recent user gesture. Resolves false when the browser refuses. */
  async popOut(): Promise<boolean> {
    if (!pipSupported() || this.pipWin) return !!this.pipWin;
    try {
      const api = (window as unknown as { documentPictureInPicture: PipApi }).documentPictureInPicture;
      const win = await api.requestWindow({ width: 440, height: 84 });
      if (this.destroyed) {
        win.close();
        return false;
      }
      this.pipWin = win;
      for (const link of document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')) {
        const l = win.document.createElement('link');
        l.rel = 'stylesheet';
        l.href = link.href;
        win.document.head.append(l);
      }
      win.document.documentElement.className = 'pip-doc';
      win.document.body.className = 'pip-body';
      win.document.addEventListener('keydown', this.handlers.onKey);
      this.root.remove();
      this.doc = win.document;
      this.build();
      win.document.body.append(this.root);
      win.addEventListener('pagehide', () => {
        if (!this.pipWin) return;
        this.pipWin = undefined;
        this.doc = document;
        this.build();
        document.body.append(this.root);
        this.update(this.lastElapsed, this.paused);
      });
      return true;
    } catch {
      return false;
    }
  }

  private lastElapsed = 0;

  private build(): void {
    const h = makeH(this.doc);
    this.toggleBtn = h('button', { class: 'bar-btn', type: 'button', onclick: () => this.handlers.onToggle() });
    const stopBtn = h('button', { class: 'bar-btn stop', type: 'button', 'aria-label': 'Stop and save', title: 'Stop and save (S)', onclick: () => this.handlers.onStop() }, icon('stop', 18, this.doc), h('span', null, 'Stop'));
    this.timeEl = h('span', { class: 'bar-time', role: 'timer', 'aria-label': 'Recording time' }, '0:00');
    this.popBtn = pipSupported() && !this.pipWin
      ? h('button', { class: 'bar-btn icon-only', type: 'button', 'aria-label': 'Pop out as floating bar', title: 'Pop out as floating bar', onclick: () => void this.popOut() }, icon('popout', 18, this.doc))
      : undefined;
    this.root = h(
      'div',
      { class: `rec-bar ${this.pipWin ? 'in-pip' : 'in-page'}`, role: 'region', 'aria-label': 'Recording controls' },
      h('span', { class: 'rec-dot', 'aria-hidden': 'true' }),
      this.timeEl,
      this.toggleBtn,
      h('button', { class: 'bar-btn pen-btn', type: 'button', title: 'Draw on the recording', onclick: () => {
        if (this.pipWin) { this.pipWin.close(); window.focus(); }
        this.handlers.onPen();
      } }, icon('pen', 16, this.doc), 'Pen'),
      stopBtn,
      this.popBtn,
    );
    this.paintToggle();
    this.timeEl.textContent = formatDuration(this.lastElapsed);
  }

  private paintToggle(): void {
    const h = makeH(this.doc);
    this.toggleBtn.replaceChildren(icon(this.paused ? 'play' : 'pause', 18, this.doc), h('span', null, this.paused ? 'Resume' : 'Pause'));
    this.toggleBtn.setAttribute('aria-label', this.paused ? 'Resume recording' : 'Pause recording');
    this.toggleBtn.title = `${this.paused ? 'Resume' : 'Pause'} (P)`;
    this.root.classList.toggle('paused', this.paused);
  }

  update(elapsed: number, paused: boolean): void {
    this.lastElapsed = elapsed;
    const text = formatDuration(elapsed);
    if (text !== this.lastText) {
      this.lastText = text;
      this.timeEl.textContent = text;
    }
    if (paused !== this.paused) {
      this.paused = paused;
      this.paintToggle();
    }
  }

  saving(): void {
    this.root.setAttribute('aria-busy', 'true');
    this.timeEl.textContent = 'Saving…';
    for (const button of this.root.querySelectorAll('button')) button.disabled = true;
  }

  destroy(): void {
    this.destroyed = true;
    if (this.pipWin) {
      const w = this.pipWin;
      this.pipWin = undefined;
      try {
        w.close();
      } catch {
        /* already closed */
      }
    }
    this.root.remove();
  }
}
