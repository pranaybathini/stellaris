// Input router: one place where keyboard, gamepad and touch reach the game's existing input (state.keys,
// state.touchStick and the key handlers of ui.js, flight.js, missions.js, journey and career).
//
// - Keyboard: a capture-phase listener on window translates the physical key through the binding table
//   (input-bindings.js buildRouteMap). It must be registered before any other window capture listener, which is why
//   hud.js initHud() installs it (main.js runs initHud first). Identity keys are left alone, so with default bindings
//   nothing changes. A translated key is re-dispatched as a KeyboardEvent with the canonical code.
// - Gamepad: polled once per frame (hooks.update); held actions become the same key events, the left stick is merged
//   into state.touchStick as an analog stick.
// - Touch: ui.js reports the virtual stick here; it is merged with the gamepad stick.
import { buildRouteMap, canonicalCode, defaultBindings, keyValueFor } from './input-bindings.js';
import { DEFAULT_GAMEPAD, diffHeld, firstPad, readGamepad } from './input-gamepad.js';

const R = {
  win: null, state: null,
  routes: new Map(), bindings: defaultBindings(), pad: { ...DEFAULT_GAMEPAD },
  down: new Map(),          // physical code -> code dispatched at keydown (null = swallowed)
  synthetic: new WeakSet(), // events this module dispatched (never routed again)
  capture: null,            // rebinding: fn(code, event) gets the next key instead of the game
  padHeld: new Set(), padIndex: -1, padId: '',
  sticks: { touch: { x: 0, y: 0, active: false }, pad: { x: 0, y: 0, active: false } },
  onPadChange: null,
};

/** Text fields keep their keys; menus and dialogs keep theirs (arrow keys walk menus, Space presses buttons). */
function routable(e, doc) {
  const t = e.target, tag = (t && t.tagName) || '';
  if (tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable)) return false;
  if (tag === 'INPUT' && t.type !== 'button' && t.type !== 'checkbox' && t.type !== 'range') return false;
  if (doc.querySelector('.modal.open') || doc.documentElement.classList.contains('menu-open')) return false;
  return true;
}

function redispatch(e, code) {
  const ev = new KeyboardEvent(e.type, {
    code, key: keyValueFor(code), repeat: e.repeat, bubbles: true, cancelable: true, composed: true,
    shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, altKey: e.altKey, metaKey: e.metaKey, location: e.location,
  });
  R.synthetic.add(ev);
  (e.target || R.win.document.body).dispatchEvent(ev);
  if (ev.defaultPrevented) e.preventDefault();
}

function onKey(e) {
  if (R.synthetic.has(e)) return;
  if (R.capture && e.type === 'keydown') {
    const fn = R.capture; R.capture = null;
    e.preventDefault(); e.stopImmediatePropagation();
    fn(e.code, e);
    return;
  }
  if (R.capture) { e.stopImmediatePropagation(); return; }
  let routed;
  if (e.type === 'keyup' && R.down.has(e.code)) { routed = R.down.get(e.code); R.down.delete(e.code); }
  else {
    if (!R.routes.has(e.code) || !routable(e, R.win.document)) { if (e.type === 'keydown') R.down.delete(e.code); return; }
    routed = R.routes.get(e.code);
    if (e.type === 'keydown') R.down.set(e.code, routed);
  }
  if (routed === undefined || routed === e.code) return;
  e.stopImmediatePropagation();
  if (routed === null) return; // an unbound default key: nothing fires
  redispatch(e, routed);
}

/** Install the keyboard router (once). `state` is the game state (state.settings.bindings is read via setBindings). */
export function installKeyRouter(win, state) {
  if (R.win) return;
  R.win = win; R.state = state;
  win.addEventListener('keydown', onKey, true);
  win.addEventListener('keyup', onKey, true);
  win.addEventListener('blur', () => { R.down.clear(); releasePad(); });
}

/** New binding table (settings change). Keys held across the change still release what they pressed. */
export function setBindings(b) { R.bindings = b || defaultBindings(); R.routes = buildRouteMap(R.bindings); }
export function setGamepadOptions(o) { R.pad = { ...DEFAULT_GAMEPAD, ...(o || {}) }; if (!R.pad.enabled) releasePad(); }

/** Rebinding: hand the next keydown to `fn(code, event)` instead of the game. Returns a cancel function. */
export function captureNextKey(fn) { R.capture = fn; return () => { if (R.capture === fn) R.capture = null; }; }
export const capturing = () => !!R.capture;

/** Fire a synthetic key event for an action's canonical code on the focused element (or body). */
export function emitKey(type, code, { repeat = false, shiftKey = false } = {}) {
  const doc = R.win && R.win.document; if (!doc || !code) return;
  const a = doc.activeElement, tag = (a && a.tagName) || '';
  const target = (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') ? doc.body : (a || doc.body);
  const ev = new KeyboardEvent(type, { code, key: keyValueFor(code), repeat, shiftKey, bubbles: true, cancelable: true, composed: true });
  R.synthetic.add(ev);
  target.dispatchEvent(ev);
}
/** Press and release an action (touch buttons use this for gear, cruise and the like). */
export function tapAction(id) { const c = id === 'help' ? 'F1' : canonicalCode(id); emitKey('keydown', c); emitKey('keyup', c); }

// ---------------------------------------------------------------- analog stick sources (touch + gamepad)
/** Report an analog stick source ('touch' or 'pad'); the merged result goes to state.touchStick. */
export function setStick(source, x, y, active) {
  const s = R.sticks[source]; if (!s) return;
  s.x = x; s.y = y; s.active = !!active;
  mergeSticks();
}
function mergeSticks() {
  const st = R.state && R.state.touchStick; if (!st) return;
  const a = R.sticks.touch, b = R.sticks.pad;
  st.active = a.active || b.active;
  st.x = clamp1((a.active ? a.x : 0) + (b.active ? b.x : 0));
  st.y = clamp1((a.active ? a.y : 0) + (b.active ? b.y : 0));
}

// ---------------------------------------------------------------- gamepad polling (once per frame)
const codeFor = (id) => (id === 'help' ? 'F1' : canonicalCode(id));
const HOLD_IDS = new Set(['boost', 'rollLeft', 'rollRight', 'brake', 'throttleUp', 'throttleDown', 'strafeLeft', 'strafeRight', 'strafeUp', 'strafeDown']);

function releasePad() {
  for (const id of R.padHeld) emitKey('keyup', codeFor(id));
  R.padHeld = new Set();
  if (R.sticks.pad.active) setStick('pad', 0, 0, false);
}

/** Poll navigator.getGamepads() (or `nav` for tests). Returns the read result, or null without a pad. */
export function pollGamepad(nav = typeof navigator !== 'undefined' ? navigator : null) {
  if (!R.win) return null;
  let list = null;
  try { list = nav && nav.getGamepads ? nav.getGamepads() : null; } catch (e) { list = null; }
  const pad = firstPad(list);
  const id = pad ? pad.id || 'Gamepad' : '';
  if (id !== R.padId) { R.padId = id; if (!pad) releasePad(); if (R.onPadChange) R.onPadChange(id); }
  if (!pad || !R.pad.enabled) return null;
  const r = readGamepad(pad, R.pad);
  const { down, up } = diffHeld(R.padHeld, r.held);
  for (const a of up) emitKey('keyup', codeFor(a));
  for (const a of down) emitKey('keydown', codeFor(a));
  // a hold cleared by a dialog or a mode change is asserted again while the button stays down (press actions are not)
  const keys = R.state && R.state.keys;
  if (keys) for (const a of r.held) if (HOLD_IDS.has(a) && !down.includes(a) && !keys[codeFor(a)]) emitKey('keydown', codeFor(a), { repeat: true });
  R.padHeld = r.held;
  const active = r.stick.x !== 0 || r.stick.y !== 0;
  if (active || R.sticks.pad.active) setStick('pad', r.stick.x, r.stick.y, active);
  return r;
}
export function onGamepadChange(fn) { R.onPadChange = fn; }
export const gamepadId = () => R.padId;

/** For tests: forget everything. */
export function _resetRouter() {
  if (R.win) { R.win.removeEventListener('keydown', onKey, true); R.win.removeEventListener('keyup', onKey, true); }
  R.win = null; R.state = null; R.capture = null; R.down.clear(); R.padHeld = new Set(); R.padId = '';
  R.sticks.touch = { x: 0, y: 0, active: false }; R.sticks.pad = { x: 0, y: 0, active: false };
  setBindings(defaultBindings()); setGamepadOptions(DEFAULT_GAMEPAD);
}

function clamp1(v) { return v < -1 ? -1 : v > 1 ? 1 : v; }
