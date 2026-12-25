// Key binding table (pure, no DOM): the actions a player can rebind, their default keys, validation of saved
// bindings, conflict detection, and the physical-key -> game-key map the key router uses.
//
// Every handler in the game (ui.js, flight.js, missions.js, journey, career) listens for the *default* key code of an
// action. Rebinding therefore works by translation: the router turns the physical key the player pressed into the
// action's canonical code (its first default) before any of those handlers sees the event. A default key that is no
// longer bound to anything is swallowed, so it cannot fire its old action.

/** kind: 'hold' (state while down) or 'press' (one action per press). group: the settings section. */
export const ACTIONS = [
  { id: 'throttleUp', label: 'Throttle up', group: 'Flight', kind: 'hold', defaults: ['KeyW'] },
  { id: 'throttleDown', label: 'Throttle down', group: 'Flight', kind: 'hold', defaults: ['KeyS'] },
  { id: 'throttleCut', label: 'Cut throttle', group: 'Flight', kind: 'press', defaults: ['Backspace'] },
  { id: 'pitchUp', label: 'Pitch up', group: 'Flight', kind: 'hold', defaults: ['ArrowUp', 'KeyI'] },
  { id: 'pitchDown', label: 'Pitch down', group: 'Flight', kind: 'hold', defaults: ['ArrowDown', 'KeyK'] },
  { id: 'yawLeft', label: 'Yaw left', group: 'Flight', kind: 'hold', defaults: ['KeyA'] },
  { id: 'yawRight', label: 'Yaw right', group: 'Flight', kind: 'hold', defaults: ['KeyD'] },
  { id: 'rollLeft', label: 'Roll left', group: 'Flight', kind: 'hold', defaults: ['KeyQ', 'ArrowLeft'] },
  { id: 'rollRight', label: 'Roll right', group: 'Flight', kind: 'hold', defaults: ['KeyE', 'ArrowRight'] },
  { id: 'strafeLeft', label: 'Strafe left', group: 'Flight', kind: 'hold', defaults: ['KeyZ'] },
  { id: 'strafeRight', label: 'Strafe right', group: 'Flight', kind: 'hold', defaults: ['KeyX'] },
  { id: 'strafeUp', label: 'Vertical thrust up', group: 'Flight', kind: 'hold', defaults: ['KeyR'] },
  { id: 'strafeDown', label: 'Vertical thrust down', group: 'Flight', kind: 'hold', defaults: ['KeyF'] },
  { id: 'boost', label: 'Boost', group: 'Flight', kind: 'hold', defaults: ['ShiftLeft', 'ShiftRight'] },
  { id: 'brake', label: 'Brake (assist off: full stop)', group: 'Flight', kind: 'hold', defaults: ['KeyB'] },
  { id: 'assist', label: 'Flight assist', group: 'Flight', kind: 'press', defaults: ['KeyL'] },
  { id: 'precision', label: 'Precision mode', group: 'Flight', kind: 'press', defaults: ['KeyP'] },
  { id: 'gear', label: 'Landing gear', group: 'Flight', kind: 'press', defaults: ['KeyG'] },
  { id: 'cruise', label: 'Cruise drive (with Shift: emergency drop)', group: 'Navigation', kind: 'press', defaults: ['KeyJ'] },
  { id: 'hyperdrive', label: 'Engage hyperdrive', group: 'Navigation', kind: 'press', defaults: ['KeyH'] },
  { id: 'navTarget', label: 'Cycle nav target', group: 'Navigation', kind: 'press', defaults: ['KeyY'] },
  { id: 'navPanel', label: 'Navigation panel', group: 'Navigation', kind: 'press', defaults: ['KeyN'] },
  { id: 'comms', label: 'Contact tower / cycle combat target', group: 'Navigation', kind: 'press', defaults: ['KeyT'] },
  { id: 'camera', label: 'Cycle camera', group: 'View', kind: 'press', defaults: ['KeyC'] },
  { id: 'hudMode', label: 'HUD mode', group: 'View', kind: 'press', defaults: ['KeyV'] },
  { id: 'missionLog', label: 'Mission log', group: 'Missions', kind: 'press', defaults: ['KeyM'] },
  { id: 'fire', label: 'Fire lasers (combat missions)', group: 'Missions', kind: 'hold', defaults: ['Space'] },
  { id: 'systemsCheck', label: 'Systems check (hold)', group: 'Missions', kind: 'hold', defaults: ['KeyO'] },
  { id: 'checkpoint', label: 'Return to checkpoint (press twice)', group: 'Missions', kind: 'press', defaults: ['KeyU'] },
  { id: 'powerEng', label: 'Power to engines', group: 'Power', kind: 'press', defaults: ['Digit1'] },
  { id: 'powerSys', label: 'Power to systems', group: 'Power', kind: 'press', defaults: ['Digit2'] },
  { id: 'powerAux', label: 'Power to shields / sensors', group: 'Power', kind: 'press', defaults: ['Digit3'] },
  { id: 'powerBalance', label: 'Balance power', group: 'Power', kind: 'press', defaults: ['Digit4'] },
];

/** Keys that keep a fixed meaning (closing dialogs, help, accepting briefings, moving focus). They cannot be bound. */
export const FIXED_KEYS = [
  { label: 'Close the topmost panel / abort a charging jump', keys: ['Escape'] },
  { label: 'Open briefing / accept mission', keys: ['Enter'] },
  { label: 'Flight manual (this list)', keys: ['F1', '?'] },
];
export const RESERVED = new Set(['Escape', 'Enter', 'NumpadEnter', 'F1', 'Tab', 'MetaLeft', 'MetaRight', 'ContextMenu', 'CapsLock', 'Delete']);

export const MAX_KEYS_PER_ACTION = 2;
export const ACTION_IDS = ACTIONS.map((a) => a.id);
const BY_ID = Object.fromEntries(ACTIONS.map((a) => [a.id, a]));
export const actionById = (id) => BY_ID[id] || null;
/** The code every game handler listens for when this action fires. */
export const canonicalCode = (id) => (BY_ID[id] ? BY_ID[id].defaults[0] : null);

const CODE_RE = /^[A-Za-z][A-Za-z0-9]{0,23}$/;
/** A KeyboardEvent.code the table accepts (letters/digits, not reserved). */
export const validCode = (c) => typeof c === 'string' && CODE_RE.test(c) && !RESERVED.has(c);

export function defaultBindings() {
  const out = {};
  for (const a of ACTIONS) out[a.id] = a.defaults.slice();
  return out;
}

/**
 * Saved bindings (any shape) -> a complete valid table. Unknown actions and bad codes are dropped, missing actions
 * get their defaults, and a code bound twice keeps only its first owner (table order), so the result is conflict-free.
 */
export function sanitizeBindings(raw) {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const out = {}, used = new Set();
  for (const a of ACTIONS) {
    const src = Array.isArray(r[a.id]) ? r[a.id] : a.defaults;
    const keys = [];
    for (const c of src) {
      if (!validCode(c) || used.has(c) || keys.length >= MAX_KEYS_PER_ACTION) continue;
      keys.push(c); used.add(c);
    }
    out[a.id] = keys;
  }
  return out;
}

export const sameBindings = (a, b) => ACTION_IDS.every((id) => {
  const x = (a && a[id]) || [], y = (b && b[id]) || [];
  return x.length === y.length && x.every((c, i) => c === y[i]);
});

/** The action that already uses `code` (ignoring `exceptId`), or null. */
export function findConflict(bindings, code, exceptId = null) {
  for (const id of ACTION_IDS) {
    if (id === exceptId) continue;
    if ((bindings[id] || []).includes(code)) return id;
  }
  return null;
}

/**
 * Bind `code` to slot `slot` (0 or 1) of `actionId`. Returns { ok, bindings, conflict, error } and never mutates the
 * input. A code used by another action is a conflict: refused unless `steal` is true, in which case the other action
 * loses that key (and may be left with none, which the caller shows).
 */
export function assignBinding(bindings, actionId, slot, code, { steal = false } = {}) {
  if (!BY_ID[actionId]) return { ok: false, bindings, conflict: null, error: 'unknown action' };
  if (!validCode(code)) return { ok: false, bindings, conflict: null, error: RESERVED.has(code) ? 'reserved' : 'invalid key' };
  const conflict = findConflict(bindings, code, actionId);
  if (conflict && !steal) return { ok: false, bindings, conflict, error: 'conflict' };
  const next = {};
  for (const id of ACTION_IDS) next[id] = (bindings[id] || []).slice();
  if (conflict) next[conflict] = next[conflict].filter((c) => c !== code);
  const keys = next[actionId].filter((c) => c !== code);
  const i = Math.max(0, Math.min(slot | 0, MAX_KEYS_PER_ACTION - 1));
  if (i >= keys.length) keys.push(code); else keys[i] = code;
  next[actionId] = keys.slice(0, MAX_KEYS_PER_ACTION);
  return { ok: true, bindings: next, conflict, error: null };
}

/** Remove slot `slot` of `actionId`. */
export function clearBinding(bindings, actionId, slot) {
  const next = {};
  for (const id of ACTION_IDS) next[id] = (bindings[id] || []).slice();
  if (next[actionId]) next[actionId].splice(slot | 0, 1);
  return next;
}

/** Actions left with no key at all (the settings panel warns about them). */
export const unboundActions = (bindings) => ACTION_IDS.filter((id) => !(bindings[id] || []).length);

/**
 * Physical code -> code the game's handlers should see. Missing entries pass through unchanged. A canonical or
 * default code that is no longer bound maps to null (swallow). With default bindings every entry is the identity.
 */
export function buildRouteMap(bindings) {
  const map = new Map();
  for (const a of ACTIONS) for (const c of a.defaults) map.set(c, null);
  // a key bound to the action it already belonged to by default passes through unchanged (ArrowLeft stays ArrowLeft
  // for roll, so menus and other listeners that read it keep working); any other bound key becomes the canonical code
  for (const a of ACTIONS) for (const c of bindings[a.id] || []) map.set(c, a.defaults.includes(c) ? c : a.defaults[0]);
  for (const [k, v] of map) if (k === v) map.delete(k);
  return map;
}

/** Actions currently bound to a physical code (normally one). */
export function actionsForCode(bindings, code) { return ACTION_IDS.filter((id) => (bindings[id] || []).includes(code)); }

const NAMES = {
  ArrowUp: '\u2191', ArrowDown: '\u2193', ArrowLeft: '\u2190', ArrowRight: '\u2192', Space: 'SPACE', Backspace: 'BACKSPACE',
  ShiftLeft: 'SHIFT', ShiftRight: 'R-SHIFT', ControlLeft: 'CTRL', ControlRight: 'R-CTRL', AltLeft: 'ALT', AltRight: 'R-ALT',
  Escape: 'ESC', Enter: 'ENTER', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'",
  Backquote: '`', Backslash: '\\', Comma: ',', Period: '.', Slash: '/', PageUp: 'PG UP', PageDown: 'PG DN', Insert: 'INS',
  Home: 'HOME', End: 'END', NumpadAdd: 'NUM +', NumpadSubtract: 'NUM -', NumpadMultiply: 'NUM *', NumpadDivide: 'NUM /', NumpadDecimal: 'NUM .',
};
/** A short on-screen name for a key code: KeyW -> W, Digit1 -> 1, ArrowUp -> the arrow glyph. */
export function keyLabel(code) {
  if (typeof code !== 'string' || !code) return '';
  if (code === '?') return '?';
  if (NAMES[code]) return NAMES[code];
  let m = /^Key([A-Z])$/.exec(code); if (m) return m[1];
  m = /^Digit(\d)$/.exec(code); if (m) return m[1];
  m = /^Numpad(\d)$/.exec(code); if (m) return 'NUM ' + m[1];
  return code.toUpperCase();
}
/** "W", "↑ / I", or "UNBOUND". */
export function bindingLabel(bindings, id) {
  const keys = (bindings && bindings[id]) || [];
  return keys.length ? keys.map(keyLabel).join(' / ') : 'UNBOUND';
}

/** `key` value for a synthetic event carrying `code` (handlers that read e.key, such as '?' for help, still work). */
export function keyValueFor(code) {
  let m = /^Key([A-Z])$/.exec(code); if (m) return m[1].toLowerCase();
  m = /^Digit(\d)$/.exec(code); if (m) return m[1];
  if (code === 'Space') return ' ';
  if (code === 'ShiftLeft' || code === 'ShiftRight') return 'Shift';
  if (/^Arrow|^Backspace$|^F\d+$/.test(code)) return code;
  return code;
}

/** Rows for the flight manual: [{ label, keys }] for every action in table order, then the fixed keys. */
export function helpRows(bindings) {
  return [
    ...ACTIONS.map((a) => ({ id: a.id, group: a.group, label: a.label, keys: bindingLabel(bindings, a.id) })),
    ...FIXED_KEYS.map((f) => ({ id: null, group: 'Always', label: f.label, keys: f.keys.map(keyLabel).join(' / ') })),
  ];
}
