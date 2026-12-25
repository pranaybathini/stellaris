import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { applyDeadzone, readGamepad, firstPad, diffHeld, sanitizeGamepad, DEFAULT_GAMEPAD, BUTTON_ACTIONS } from '../../../public/js/game/input-gamepad.js';
import { installKeyRouter, pollGamepad, setGamepadOptions, setBindings, setStick, _resetRouter } from '../../../public/js/game/input-router.js';
import { assignBinding, defaultBindings } from '../../../public/js/game/input-bindings.js';

const btn = (pressed = false, value = pressed ? 1 : 0) => ({ pressed, value });
const pad = ({ axes = [0, 0, 0, 0], down = {}, connected = true, id = 'Xbox Wireless Controller (STANDARD GAMEPAD)' } = {}) => ({
  id, connected, mapping: 'standard', axes, buttons: Array.from({ length: 17 }, (_, i) => (i in down ? (typeof down[i] === 'number' ? btn(false, down[i]) : btn(down[i])) : btn())),
});

describe('gamepad mapping (pure)', () => {
  it('applies a radial deadzone and rescales beyond it', () => {
    expect(applyDeadzone(0.1, 0.05, 0.15)).toEqual([0, 0]);
    const [x, y] = applyDeadzone(1, 0, 0.15);
    expect(x).toBeCloseTo(1); expect(y).toBe(0);
    const [hx] = applyDeadzone(0.575, 0, 0.15);
    expect(hx).toBeCloseTo(0.5, 2);
  });
  it('maps sticks, triggers, bumpers and face buttons to actions', () => {
    const r = readGamepad(pad({ axes: [0.6, -0.8, -0.9, 0.7], down: { 0: true, 4: true, 7: 0.9, 6: 0.1 } }));
    expect(r.stick.x).toBeGreaterThan(0.4);
    expect(r.stick.y).toBeLessThan(-0.6);
    expect([...r.held].sort()).toEqual(['boost', 'rollLeft', 'strafeDown', 'strafeLeft', 'throttleUp'].sort());
    expect(readGamepad(pad({ down: { 6: 0.5 } })).held.has('brake')).toBe(true);
    expect(BUTTON_ACTIONS[1]).toBe('gear');
    expect(BUTTON_ACTIONS[2]).toBe('cruise');
    expect(BUTTON_ACTIONS[3]).toBe('camera');
  });
  it('honours invert, sensitivity and enable options', () => {
    const p = pad({ axes: [0.5, 0.5, 0, 0] });
    const base = readGamepad(p);
    const inv = readGamepad(p, { ...DEFAULT_GAMEPAD, invertY: true, invertX: true });
    expect(inv.stick.x).toBeCloseTo(-base.stick.x); expect(inv.stick.y).toBeCloseTo(-base.stick.y);
    const fast = readGamepad(p, { ...DEFAULT_GAMEPAD, sensitivity: 2 });
    expect(Math.abs(fast.stick.x)).toBeGreaterThan(Math.abs(base.stick.x));
    expect(Math.abs(fast.stick.x)).toBeLessThanOrEqual(1);
    const off = readGamepad(pad({ axes: [1, 1, 0, 0], down: { 0: true } }), { ...DEFAULT_GAMEPAD, enabled: false });
    expect(off.stick).toEqual({ x: 0, y: 0 }); expect(off.held.size).toBe(0);
  });
  it('ignores disconnected pads, diffs held sets and sanitizes options', () => {
    expect(firstPad([null, pad({ connected: false }), pad({ id: 'second' })]).id).toBe('second');
    expect(firstPad(null)).toBe(null);
    expect(diffHeld(new Set(['a', 'b']), new Set(['b', 'c']))).toEqual({ down: ['c'], up: ['a'] });
    expect(sanitizeGamepad({ deadzone: 9, sensitivity: 'x', invertY: 1 })).toEqual({ ...DEFAULT_GAMEPAD, deadzone: 0.4 });
  });
});

// The router in node: a fake window/document with EventTarget, and a minimal KeyboardEvent.
class FakeKeyboardEvent extends Event {
  constructor(type, o = {}) { super(type, o); Object.assign(this, { code: o.code, key: o.key, repeat: !!o.repeat, shiftKey: !!o.shiftKey }); }
}

describe('gamepad polling through the router (mock navigator.getGamepads)', () => {
  let win, events, state, current;
  beforeEach(() => {
    globalThis.KeyboardEvent = FakeKeyboardEvent;
    events = [];
    const body = new EventTarget();
    for (const t of ['keydown', 'keyup']) body.addEventListener(t, (e) => events.push(`${t}:${e.code}${e.repeat ? ':repeat' : ''}`));
    win = new EventTarget();
    win.document = { body, activeElement: null, querySelector: () => null, documentElement: { classList: { contains: () => false } } };
    state = { keys: {}, touchStick: { x: 0, y: 0, active: false } };
    _resetRouter();
    installKeyRouter(win, state);
    current = [null];
  });
  afterEach(() => { _resetRouter(); delete globalThis.KeyboardEvent; });
  const nav = { getGamepads: () => current };

  it('turns button presses into the actions’ key events, once per press', () => {
    current = [pad({ down: { 1: true } })];
    pollGamepad(nav); pollGamepad(nav);
    expect(events).toEqual(['keydown:KeyG']);
    current = [pad()];
    pollGamepad(nav);
    expect(events).toEqual(['keydown:KeyG', 'keyup:KeyG']);
  });
  it('holds thrust actions while the trigger is down and re-asserts a hold that was cleared', () => {
    current = [pad({ down: { 7: 1 } })];
    pollGamepad(nav);
    expect(events).toEqual(['keydown:KeyW']);
    state.keys.KeyW = true; pollGamepad(nav);
    expect(events.length).toBe(1);
    state.keys = {}; pollGamepad(nav); // e.g. a dialog cleared the keys while the trigger stayed down
    expect(events[1]).toBe('keydown:KeyW:repeat');
  });
  it('merges the left stick into the analog stick with the touch stick', () => {
    current = [pad({ axes: [0.9, 0, 0, 0] })];
    pollGamepad(nav);
    expect(state.touchStick.active).toBe(true);
    expect(state.touchStick.x).toBeGreaterThan(0.8);
    setStick('touch', 0.5, 0, true);
    expect(state.touchStick.x).toBe(1);
    current = [pad()];
    pollGamepad(nav);
    expect(state.touchStick.x).toBe(0.5);
  });
  it('releases everything when the pad disconnects or is disabled', () => {
    current = [pad({ down: { 0: true, 5: true } })];
    pollGamepad(nav);
    current = [null];
    pollGamepad(nav);
    expect(events.filter((e) => e.startsWith('keyup')).sort()).toEqual(['keyup:KeyE', 'keyup:ShiftLeft'].sort());
    current = [pad({ down: { 0: true } })];
    setGamepadOptions({ enabled: false });
    expect(pollGamepad(nav)).toBe(null);
  });
  it('rebinding moves keyboard keys: the new key reaches the game as the action’s code, the old one is swallowed', () => {
    setBindings(assignBinding(defaultBindings(), 'gear', 0, 'F7').bindings);
    const seen = [];
    win.addEventListener('keydown', (e) => seen.push(e.code)); // a game listener after the router
    const press = (code) => win.dispatchEvent(new FakeKeyboardEvent('keydown', { code, bubbles: true, cancelable: true }));
    press('F7'); press('KeyG'); press('KeyW');
    // F7 is stopped and re-dispatched on its target (here the window itself) as KeyG; the physical KeyG is swallowed
    // because gear no longer owns it; KeyW passes through untouched
    expect(seen).toEqual(['KeyG', 'KeyW']);
  });
});
