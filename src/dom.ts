// Tiny DOM helpers. No framework; elements are built with h().
export type Child = Node | string | number | null | undefined | false;
type Props = Record<string, unknown>;

export function makeH(doc: Document) {
  return function h<K extends keyof HTMLElementTagNameMap>(tag: K, props?: Props | null, ...children: Child[]): HTMLElementTagNameMap[K] {
    const el = doc.createElement(tag);
    for (const [k, v] of Object.entries(props ?? {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = String(v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
      else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'hidden') (el as unknown as Record<string, unknown>)[k] = v;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
    append(el, children, doc);
    return el;
  };
}

export function append(el: Element, children: Child[], doc: Document = document): void {
  for (const c of children) {
    if (c == null || c === false) continue;
    el.append(typeof c === 'object' ? c : doc.createTextNode(String(c)));
  }
}

export const h = makeH(document);

export function clear(el: Element): void {
  while (el.firstChild) el.removeChild(el.firstChild);
}

export const $ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document): T => {
  const el = root.querySelector<T>(sel);
  if (!el) throw new Error(`Missing element ${sel}`);
  return el;
};

// ---- Announcements and toasts -------------------------------------------------------------

let toastTimer: number | undefined;
export function toast(message: string, kind: 'info' | 'error' = 'info', ms = 4500): void {
  const el = document.getElementById('toast');
  const live = document.getElementById('live');
  if (!el) return;
  el.textContent = message;
  el.dataset.kind = kind;
  el.hidden = false;
  if (live) live.textContent = message;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (el.hidden = true), ms);
}

export function announce(message: string): void {
  const live = document.getElementById('live');
  if (live) live.textContent = message;
}

// ---- Dialogs ------------------------------------------------------------------------------

export interface ModalHandle {
  dialog: HTMLDialogElement;
  close(): void;
}

/** Opens a native modal <dialog> with a header and body. Focus is trapped by the browser. */
export function openModal(opts: { title: string; body: Node; className?: string; onClose?: () => void; labelledBy?: string }): ModalHandle {
  const closeBtn = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close' });
  const titleId = `dlg-${Math.random().toString(36).slice(2, 8)}`;
  const dialog = h(
    'dialog',
    { class: `modal ${opts.className ?? ''}`, 'aria-labelledby': titleId },
    h('div', { class: 'modal-head' }, h('h2', { id: titleId }, opts.title), closeBtn),
    opts.body,
  );
  const handle: ModalHandle = {
    dialog,
    close: () => {
      if (dialog.open) dialog.close();
    },
  };
  closeBtn.addEventListener('click', handle.close);
  dialog.addEventListener('close', () => {
    opts.onClose?.();
    dialog.remove();
  });
  // Click on the backdrop closes.
  dialog.addEventListener('mousedown', (e) => {
    if (e.target === dialog) handle.close();
  });
  document.body.append(dialog);
  dialog.showModal();
  return handle;
}

/** Plain-language confirm dialog. Resolves true when the user confirms. */
export function confirmDialog(opts: { title: string; message: string; confirm: string; danger?: boolean }): Promise<boolean> {
  return new Promise((resolve) => {
    let result = false;
    const cancel = h('button', { class: 'btn ghost', type: 'button' }, 'Cancel');
    const ok = h('button', { class: `btn ${opts.danger ? 'danger' : 'primary'}`, type: 'button' }, opts.confirm);
    const body = h('div', { class: 'modal-body' }, h('p', null, opts.message), h('div', { class: 'modal-actions' }, cancel, ok));
    const m = openModal({ title: opts.title, body, className: 'small', onClose: () => resolve(result) });
    cancel.addEventListener('click', m.close);
    ok.addEventListener('click', () => {
      result = true;
      m.close();
    });
    cancel.focus();
  });
}

export function download(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
