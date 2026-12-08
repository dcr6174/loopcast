import { describe, expect, it } from 'vitest';
import { isTypingTarget, keyLabel, resolveShortcut, SHORTCUTS, SPEEDS, stepSpeed } from '../src/lib/shortcuts';

describe('resolveShortcut', () => {
  it('maps keys per scope', () => {
    expect(resolveShortcut('home', { key: 'r' })).toBe('record');
    expect(resolveShortcut('home', { key: 'R', shift: true })).toBe('record');
    expect(resolveShortcut('recording', { key: ' ' })).toBe('pause');
    expect(resolveShortcut('recording', { key: 's' })).toBe('stop');
    expect(resolveShortcut('player', { key: 'ArrowLeft' })).toBe('back5');
    expect(resolveShortcut('player', { key: 'k' })).toBe('play');
  });
  it('keeps scopes apart', () => {
    expect(resolveShortcut('home', { key: 's' })).toBeUndefined();
    expect(resolveShortcut('player', { key: 'r' })).toBeUndefined();
  });
  it('ignores modifier combos so browser shortcuts keep working', () => {
    expect(resolveShortcut('home', { key: 'r', ctrl: true })).toBeUndefined();
    expect(resolveShortcut('player', { key: 'f', meta: true })).toBeUndefined();
    expect(resolveShortcut('player', { key: 'f', alt: true })).toBeUndefined();
  });
  it('has no duplicate key within a scope', () => {
    const seen = new Set<string>();
    for (const s of SHORTCUTS) for (const k of s.keys) {
      const id = `${s.scope}:${k.toLowerCase()}`;
      expect(seen.has(id)).toBe(false);
      seen.add(id);
    }
  });
});

describe('helpers', () => {
  it('detects typing targets', () => {
    expect(isTypingTarget('input')).toBe(true);
    expect(isTypingTarget('SELECT')).toBe(true);
    expect(isTypingTarget('DIV', true)).toBe(true);
    expect(isTypingTarget('BUTTON')).toBe(false);
    expect(isTypingTarget(undefined)).toBe(false);
  });
  it('labels keys', () => {
    expect(keyLabel(' ')).toBe('Space');
    expect(keyLabel('r')).toBe('R');
    expect(keyLabel('ArrowLeft')).toBe('←');
  });
  it('steps playback speed within bounds', () => {
    expect(stepSpeed(1, 1)).toBe(1.25);
    expect(stepSpeed(1, -1)).toBe(0.75);
    expect(stepSpeed(SPEEDS[0], -1)).toBe(SPEEDS[0]);
    expect(stepSpeed(2, 1)).toBe(2);
    expect(stepSpeed(1.1, 1)).toBe(1.5);
  });
});
