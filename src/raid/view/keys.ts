// Key bindings: every movement action, the movement abilities and Pause can go on any key, two
// keys each (like the game's primary and secondary bindings). Keys are KeyboardEvent.code values,
// the physical key, so a binding means the same key on every keyboard layout; `keyLabel` shows
// what is printed on it where the browser can tell.

export type Action = 'forward' | 'back' | 'turnLeft' | 'turnRight' | 'strafeLeft' | 'strafeRight' | 'sprint' | 'blink' | 'pause';

export const ACTIONS: readonly { id: Action; label: string }[] = [
  { id: 'forward', label: 'Move forward' },
  { id: 'back', label: 'Move backward' },
  { id: 'turnLeft', label: 'Turn left' },
  { id: 'turnRight', label: 'Turn right' },
  { id: 'strafeLeft', label: 'Strafe left' },
  { id: 'strafeRight', label: 'Strafe right' },
  { id: 'sprint', label: 'Sprint' },
  { id: 'blink', label: 'Blink' },
  { id: 'pause', label: 'Pause' },
];

/** two keys per action ('' = none) */
export type Bindings = Record<Action, [string, string]>;

export const DEFAULT_BINDINGS: Bindings = {
  forward: ['KeyW', 'ArrowUp'],
  back: ['KeyS', 'ArrowDown'],
  turnLeft: ['KeyA', 'ArrowLeft'],
  turnRight: ['KeyD', 'ArrowRight'],
  strafeLeft: ['KeyQ', ''],
  strafeRight: ['KeyE', ''],
  sprint: ['Digit1', 'Numpad1'],
  blink: ['Digit2', 'Numpad2'],
  pause: ['KeyP', ''],
};

/** Escape cancels a binding and Tab moves the focus, so neither can be bound. */
export const UNBINDABLE: ReadonlySet<string> = new Set(['Escape', 'Tab']);

const copy = (b: Bindings): Bindings => Object.fromEntries(ACTIONS.map(({ id }) => [id, [...b[id]]])) as Bindings;

/**
 * Put `code` on `action`'s key `slot`. A key does one thing: it leaves any other action (or the
 * other slot) it was on. `from` is the action it was taken from, if another.
 */
export function bindKey(b: Bindings, action: Action, slot: 0 | 1, code: string): { bindings: Bindings; from: Action | null } {
  const next = copy(b);
  let from: Action | null = null;
  for (const { id } of ACTIONS) {
    for (const i of [0, 1] as const) {
      if (next[id][i] !== code || (id === action && i === slot)) continue;
      next[id][i] = '';
      if (id !== action) from = id;
    }
  }
  next[action][slot] = code;
  return { bindings: next, from };
}

export function clearKey(b: Bindings, action: Action, slot: 0 | 1): Bindings {
  const next = copy(b);
  next[action][slot] = '';
  return next;
}

/** The action `code` is bound to, or null. */
export function actionOf(b: Bindings, code: string): Action | null {
  return ACTIONS.find(({ id }) => b[id].includes(code))?.id ?? null;
}

/** Whether a key of `action` is held. */
export function isHeld(b: Bindings, keys: ReadonlySet<string>, action: Action): boolean {
  return b[action].some((c) => c !== '' && keys.has(c));
}

/** Saved bindings made valid: missing actions get their defaults, a key stays on one action only. */
export function cleanBindings(saved: unknown): Bindings {
  let b = copy(DEFAULT_BINDINGS);
  if (!saved || typeof saved !== 'object') return b;
  const s = saved as Record<string, unknown>;
  // first clear every slot that was saved, then bind them in order (later duplicates win)
  const wanted: Array<[Action, 0 | 1, string]> = [];
  for (const { id } of ACTIONS) {
    const v = s[id];
    if (!Array.isArray(v)) continue;
    for (const i of [0, 1] as const) {
      const code = v[i];
      b[id][i] = '';
      if (typeof code === 'string' && code.length > 0 && code.length <= 32 && !UNBINDABLE.has(code)) wanted.push([id, i, code]);
    }
  }
  for (const [id, i, code] of wanted) b = bindKey(b, id, i, code).bindings;
  return b;
}

const NAMED: Record<string, string> = {
  ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Space: 'Space', Enter: 'Enter', Backspace: 'Backspace',
  ShiftLeft: 'Left Shift', ShiftRight: 'Right Shift', ControlLeft: 'Left Ctrl', ControlRight: 'Right Ctrl',
  AltLeft: 'Left Alt', AltRight: 'Right Alt', MetaLeft: 'Left ⌘', MetaRight: 'Right ⌘', CapsLock: 'Caps Lock',
  Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';', Quote: "'",
  Comma: ',', Period: '.', Slash: '/', IntlBackslash: '<', Insert: 'Ins', Delete: 'Del', Home: 'Home', End: 'End',
  PageUp: 'PgUp', PageDown: 'PgDn', NumpadAdd: 'Num +', NumpadSubtract: 'Num -', NumpadMultiply: 'Num *', NumpadDivide: 'Num /',
  NumpadDecimal: 'Num .', NumpadEnter: 'Num Enter',
};

/**
 * A short name for a key: KeyQ → Q, Digit1 → 1, Numpad1 → Num 1, ArrowUp → ↑, '' → –.
 * `layout` (the browser's keyboard layout map) names the character keys as printed on the
 * keyboard, e.g. A for KeyQ on a French one.
 */
export function keyLabel(code: string, layout?: ReadonlyMap<string, string> | null): string {
  if (!code) return '–';
  const printed = layout?.get(code);
  if (printed && printed.trim()) return printed.length === 1 ? printed.toUpperCase() : printed;
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (/^Numpad\d$/.test(code)) return `Num ${code.slice(6)}`;
  return NAMED[code] ?? code;
}
