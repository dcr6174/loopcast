import { describe, it, expect } from 'vitest';
import { acquireOwnership } from '../src/ownership';

function fakeManager(): LockManager {
  let held = false;
  return {
    async request(_name: string, _options: LockOptions, callback: (lock: Lock | null) => unknown) {
      if (held) return callback(null);
      held = true;
      try { return await callback({name: _name, mode: 'exclusive'}); }
      finally { held = false; }
    },
  } as unknown as LockManager;
}
describe('recording ownership', () => {
  it('blocks another tab until the owner releases', async () => {
    const manager = fakeManager();
    const release = await acquireOwnership(manager);
    expect(release).toBeTypeOf('function');
    expect(await acquireOwnership(manager)).toBeUndefined();
    release!();
    await Promise.resolve();
    const next = await acquireOwnership(manager);
    expect(next).toBeTypeOf('function');
    next!();
  });
});
