// Gamepad mapping (pure): a standard-mapping Gamepad snapshot -> an analog flight stick plus the set of actions held.
// The router (input-router.js) turns changes in that set into the same key events the keyboard produces, so every
// gate the game already has (menus, dialogs, typing, flight mode) applies to the gamepad too.
//
// Standard mapping (W3C Gamepad spec): buttons 0 A, 1 B, 2 X, 3 Y, 4 LB, 5 RB, 6 LT, 7 RT, 8 Back, 9 Start,
// 10 L3, 11 R3, 12-15 d-pad up/down/left/right; axes 0/1 left stick, 2/3 right stick (+y is down).

export const DEFAULT_GAMEPAD = Object.freeze({ enabled: true, deadzone: 0.15, sensitivity: 1, invertY: false, invertX: false });

/** Button index -> action id (input-bindings.js ids, plus 'help' for the fixed F1). */
export const BUTTON_ACTIONS = Object.freeze({
  0: 'boost', 1: 'gear', 2: 'cruise', 3: 'camera',
  4: 'rollLeft', 5: 'rollRight', 6: 'brake', 7: 'throttleUp',
  8: 'hudMode', 9: 'help', 10: 'assist', 11: 'navPanel',
  12: 'throttleUp', 13: 'throttleDown', 14: 'navTarget', 15: 'comms',
});
export const TRIGGER_ON = 0.3;   // analog trigger value that counts as pressed
export const STRAFE_ON = 0.5;    // right-stick deflection that fires a strafe thruster

const num = (v, lo, hi, d) => { const x = Number(v); return (typeof v === 'number' || typeof v === 'string') && v !== '' && Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d; };
export function sanitizeGamepad(raw, base = DEFAULT_GAMEPAD) {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  return {
    enabled: typeof r.enabled === 'boolean' ? r.enabled : base.enabled,
    deadzone: Math.round(num(r.deadzone, 0.05, 0.4, base.deadzone) * 100) / 100,
    sensitivity: Math.round(num(r.sensitivity, 0.3, 2, base.sensitivity) * 100) / 100,
    invertY: typeof r.invertY === 'boolean' ? r.invertY : base.invertY,
    invertX: typeof r.invertX === 'boolean' ? r.invertX : base.invertX,
  };
}
export const sameGamepad = (a, b) => !!a && !!b && Object.keys(DEFAULT_GAMEPAD).every((k) => a[k] === b[k]);

/** Radial deadzone with rescaling, so motion starts smoothly at the edge of the dead area. Returns [x, y]. */
export function applyDeadzone(x, y, dz) {
  const m = Math.hypot(x, y);
  if (!(m > dz)) return [0, 0];
  const k = Math.min(1, (m - dz) / (1 - dz)) / m;
  return [x * k, y * k];
}

const pressed = (b) => !!b && (typeof b === 'object' ? (b.pressed || b.value > TRIGGER_ON) : b > TRIGGER_ON);

/**
 * Read one gamepad. Returns { stick: { x, y } (−1..1, touch-stick convention: +x yaws right, +y pitches like dragging
 * down), held: Set of action ids }. A disconnected or missing pad reads as idle.
 */
export function readGamepad(pad, opts = DEFAULT_GAMEPAD) {
  const held = new Set(), out = { stick: { x: 0, y: 0 }, held };
  if (!pad || pad.connected === false || !opts.enabled) return out;
  const ax = pad.axes || [], bt = pad.buttons || [];
  let [x, y] = applyDeadzone(Number(ax[0]) || 0, Number(ax[1]) || 0, opts.deadzone);
  const s = opts.sensitivity || 1;
  x = clamp1(x * s * (opts.invertX ? -1 : 1)); y = clamp1(y * s * (opts.invertY ? -1 : 1));
  out.stick.x = x; out.stick.y = y;
  const [rx, ry] = applyDeadzone(Number(ax[2]) || 0, Number(ax[3]) || 0, opts.deadzone);
  if (rx <= -STRAFE_ON) held.add('strafeLeft'); else if (rx >= STRAFE_ON) held.add('strafeRight');
  if (ry <= -STRAFE_ON) held.add('strafeUp'); else if (ry >= STRAFE_ON) held.add('strafeDown');
  for (const [i, id] of Object.entries(BUTTON_ACTIONS)) if (pressed(bt[i])) held.add(id);
  return out;
}

/** First connected standard pad from navigator.getGamepads() (or a mock list), else null. */
export function firstPad(list) {
  if (!list) return null;
  for (const p of list) if (p && p.connected !== false) return p;
  return null;
}

/** Actions that went down and up between two held sets. */
export function diffHeld(prev, next) {
  const down = [], up = [];
  for (const a of next) if (!prev.has(a)) down.push(a);
  for (const a of prev) if (!next.has(a)) up.push(a);
  return { down, up };
}

/** One line per button for the flight manual. */
export const GAMEPAD_HELP = [
  ['Left stick', 'Pitch and yaw'], ['Right stick', 'Strafe and vertical thrust'],
  ['RT / LT', 'Throttle up / brake'], ['LB / RB', 'Roll left / right'],
  ['A', 'Boost'], ['B', 'Landing gear'], ['X', 'Cruise drive'], ['Y', 'Cycle camera'],
  ['D-pad up / down', 'Throttle up / down'], ['D-pad left / right', 'Nav target / contact tower'],
  ['L3 / R3', 'Flight assist / navigation panel'], ['Back / Start', 'HUD mode / flight manual'],
];

function clamp1(v) { return v < -1 ? -1 : v > 1 ? 1 : v; }
