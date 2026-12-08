// Web Locks are origin-wide and automatically released when a tab closes or crashes.
const LOCK = 'loopcast:recording-library-writer';
export type Release = () => void;

/** Nonblocking exclusive ownership. Fail closed when the browser cannot coordinate tabs. */
export async function acquireOwnership(manager: LockManager | undefined = navigator.locks): Promise<Release | undefined> {
  if (!manager) throw new Error('This browser cannot safely coordinate recording tabs. Use a current desktop browser.');
  return new Promise<Release | undefined>((resolve, reject) => {
    void manager.request(LOCK, {mode: 'exclusive', ifAvailable: true}, lock => {
      if (!lock) { resolve(undefined); return; }
      return new Promise<void>(release => resolve(release));
    }).catch(reject);
  });
}

export async function ownershipAvailable(): Promise<boolean> {
  try {
    const release = await acquireOwnership();
    if (!release) return false;
    release();
    return true;
  } catch { return false; }
}

export async function withOwnership<T>(action: () => Promise<T>): Promise<T> {
  const release = await acquireOwnership();
  if (!release) throw new Error('A recording or recovery is active in another tab. Stop it there and try again.');
  try { return await action(); }
  finally { release(); }
}
