/** Keyboard shortcut map. Pure: takes a key description, returns an action id. */

export type Scope = 'home' | 'setup' | 'recording' | 'player';

export type Action =
  | 'record'
  | 'start'
  | 'pause'
  | 'stop'
  | 'discard'
  | 'help'
  | 'play'
  | 'back5'
  | 'fwd5'
  | 'back1'
  | 'fwd1'
  | 'slower'
  | 'faster'
  | 'setIn'
  | 'setOut'
  | 'captions'
  | 'mute'
  | 'fullscreen'
  | 'home';

export interface KeyInfo {
  key: string;
  shift?: boolean;
  ctrl?: boolean;
  alt?: boolean;
  meta?: boolean;
}

export interface ShortcutDef {
  scope: Scope;
  keys: string[];
  /** Label shown in the help dialog. */
  label: string;
  action: Action;
}

export const SHORTCUTS: ShortcutDef[] = [
  { scope: 'home', keys: ['r'], label: 'Start a new recording', action: 'record' },
  { scope: 'home', keys: ['?'], label: 'Show shortcuts', action: 'help' },
  { scope: 'setup', keys: ['Enter'], label: 'Start recording (3-2-1 countdown)', action: 'start' },
  { scope: 'recording', keys: ['p', ' '], label: 'Pause or resume', action: 'pause' },
  { scope: 'recording', keys: ['s'], label: 'Stop and save', action: 'stop' },
  { scope: 'recording', keys: ['Escape'], label: 'Cancel during countdown', action: 'discard' },
  { scope: 'recording', keys: ['?'], label: 'Show shortcuts', action: 'help' },
  { scope: 'player', keys: [' ', 'k'], label: 'Play or pause', action: 'play' },
  { scope: 'player', keys: ['ArrowLeft'], label: 'Back 5 seconds', action: 'back5' },
  { scope: 'player', keys: ['ArrowRight'], label: 'Forward 5 seconds', action: 'fwd5' },
  { scope: 'player', keys: ['j'], label: 'Back 1 second', action: 'back1' },
  { scope: 'player', keys: ['l'], label: 'Forward 1 second', action: 'fwd1' },
  { scope: 'player', keys: ['['], label: 'Slower', action: 'slower' },
  { scope: 'player', keys: [']'], label: 'Faster', action: 'faster' },
  { scope: 'player', keys: ['i'], label: 'Trim: set start here', action: 'setIn' },
  { scope: 'player', keys: ['o'], label: 'Trim: set end here', action: 'setOut' },
  { scope: 'player', keys: ['c'], label: 'Captions on or off', action: 'captions' },
  { scope: 'player', keys: ['m'], label: 'Mute', action: 'mute' },
  { scope: 'player', keys: ['f'], label: 'Full screen', action: 'fullscreen' },
  { scope: 'player', keys: ['Escape'], label: 'Back to library', action: 'home' },
  { scope: 'player', keys: ['?'], label: 'Show shortcuts', action: 'help' },
];

/** Keys that must not trigger shortcuts while the user is typing. */
export function isTypingTarget(tag: string | undefined, editable = false): boolean {
  if (editable) return true;
  const t = (tag ?? '').toUpperCase();
  return t === 'INPUT' || t === 'TEXTAREA' || t === 'SELECT';
}

/** Resolves a key press to an action for a scope, or undefined. Ignores Ctrl/Alt/Meta combos. */
export function resolveShortcut(scope: Scope, k: KeyInfo, list: ShortcutDef[] = SHORTCUTS): Action | undefined {
  if (k.ctrl || k.alt || k.meta) return undefined;
  const key = k.key.length === 1 ? k.key.toLowerCase() : k.key;
  for (const s of list) {
    if (s.scope !== scope) continue;
    if (s.keys.some((x) => (x.length === 1 ? x.toLowerCase() : x) === key)) return s.action;
  }
  return undefined;
}

/** Pretty key name for the help dialog. */
export function keyLabel(key: string): string {
  const map: Record<string, string> = { ' ': 'Space', ArrowLeft: '←', ArrowRight: '→', Escape: 'Esc' };
  return map[key] ?? (key.length === 1 ? key.toUpperCase() : key);
}

/** Playback speeds offered in the player. */
export const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];

/** Next speed up or down from the current one, clamped to the list. */
export function stepSpeed(current: number, dir: 1 | -1, speeds = SPEEDS): number {
  let i = speeds.findIndex((s) => Math.abs(s - current) < 0.001);
  if (i < 0) i = speeds.findIndex((s) => s >= current);
  if (i < 0) i = speeds.length - 1;
  return speeds[Math.min(speeds.length - 1, Math.max(0, i + dir))];
}
