import { describe, it, expect } from 'vitest';
import {
  ACTIONS, ACTION_IDS, defaultBindings, sanitizeBindings, sameBindings, findConflict, assignBinding, clearBinding,
  unboundActions, buildRouteMap, keyLabel, bindingLabel, helpRows, canonicalCode, validCode, MAX_KEYS_PER_ACTION,
} from '../../../public/js/game/input-bindings.js';
import { DEFAULT_SETTINGS, sanitizeSettings, saveSettings, loadSettings, sameSetting, SETTINGS_KEY } from '../../../public/js/game/settings.js';

const memStorage = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};

describe('binding table', () => {
  it('keeps the shipped default keys and is conflict-free', () => {
    const b = defaultBindings();
    expect(b.throttleUp).toEqual(['KeyW']);
    expect(b.gear).toEqual(['KeyG']);
    expect(b.pitchUp).toEqual(['ArrowUp', 'KeyI']);
    expect(b.boost).toEqual(['ShiftLeft', 'ShiftRight']);
    expect(b.fire).toEqual(['Space']);
    const all = ACTION_IDS.flatMap((id) => b[id]);
    expect(new Set(all).size).toBe(all.length);
    expect(unboundActions(b)).toEqual([]);
  });
  it('with default bindings the router translates nothing', () => {
    expect(buildRouteMap(defaultBindings()).size).toBe(0);
  });
  it('rejects reserved and malformed codes', () => {
    for (const c of ['Escape', 'Enter', 'F1', 'Tab', '', 'Key W', 42, null, '1Key']) expect(validCode(c)).toBe(false);
    expect(validCode('KeyQ')).toBe(true);
    expect(assignBinding(defaultBindings(), 'gear', 0, 'Escape')).toMatchObject({ ok: false, error: 'reserved' });
    expect(assignBinding(defaultBindings(), 'nope', 0, 'KeyQ')).toMatchObject({ ok: false, error: 'unknown action' });
  });
});

describe('binding conflicts', () => {
  it('finds the action that already owns a key', () => {
    const b = defaultBindings();
    expect(findConflict(b, 'KeyW')).toBe('throttleUp');
    expect(findConflict(b, 'KeyW', 'throttleUp')).toBe(null);
    expect(findConflict(b, 'F9')).toBe(null);
  });
  it('refuses a conflicting key unless told to take it, and never mutates the input', () => {
    const b = defaultBindings();
    const r = assignBinding(b, 'gear', 0, 'KeyW');
    expect(r).toMatchObject({ ok: false, conflict: 'throttleUp', error: 'conflict' });
    expect(r.bindings).toBe(b);
    const s = assignBinding(b, 'gear', 0, 'KeyW', { steal: true });
    expect(s.ok).toBe(true);
    expect(s.conflict).toBe('throttleUp');
    expect(s.bindings.gear).toEqual(['KeyW']);
    expect(s.bindings.throttleUp).toEqual([]);
    expect(unboundActions(s.bindings)).toEqual(['throttleUp']);
    expect(b.gear).toEqual(['KeyG']);
    expect(b.throttleUp).toEqual(['KeyW']);
  });
  it('fills a second slot, replaces a slot, and caps keys per action', () => {
    let b = assignBinding(defaultBindings(), 'gear', 1, 'F7').bindings;
    expect(b.gear).toEqual(['KeyG', 'F7']);
    b = assignBinding(b, 'gear', 0, 'F8').bindings;
    expect(b.gear).toEqual(['F8', 'F7']);
    b = assignBinding(b, 'gear', 5, 'F6').bindings;
    expect(b.gear.length).toBeLessThanOrEqual(MAX_KEYS_PER_ACTION);
    expect(clearBinding(b, 'gear', 0).gear).toEqual(b.gear.slice(1));
  });
  it('routes a rebound key to the action’s original code and swallows the freed default', () => {
    const b = assignBinding(defaultBindings(), 'gear', 0, 'F7').bindings;
    const m = buildRouteMap(b);
    expect(m.get('F7')).toBe('KeyG');
    expect(m.get('KeyG')).toBe(null);
    expect(m.has('KeyW')).toBe(false);
    // swapping two keys routes each to the other's canonical code
    let s = assignBinding(defaultBindings(), 'yawLeft', 0, 'KeyD', { steal: true }).bindings;
    s = assignBinding(s, 'yawRight', 0, 'KeyA', { steal: true }).bindings;
    const sm = buildRouteMap(s);
    expect(sm.get('KeyD')).toBe('KeyA');
    expect(sm.get('KeyA')).toBe('KeyD');
  });
});

describe('binding persistence', () => {
  it('sanitizes saved tables: drops junk, restores missing actions, removes duplicates', () => {
    const b = sanitizeBindings({ gear: ['KeyW', 'Escape', 'F7', 'F8'], nonsense: ['KeyQ'], pitchUp: 'ArrowUp' });
    expect(b.gear).toEqual(['F7', 'F8']); // KeyW stays with throttleUp (first owner in table order), Escape is reserved
    expect(b.throttleUp).toEqual(['KeyW']);
    expect(b).not.toHaveProperty('nonsense');
    expect(b.pitchUp).toEqual(['ArrowUp', 'KeyI']);
    const all = ACTION_IDS.flatMap((id) => b[id]);
    expect(new Set(all).size).toBe(all.length);
    for (const junk of [null, 1, 'x', []]) expect(sameBindings(sanitizeBindings(junk), defaultBindings())).toBe(true);
  });
  it('round-trips custom bindings and gamepad options through settings storage', () => {
    const st = memStorage();
    const bindings = assignBinding(defaultBindings(), 'gear', 0, 'F7').bindings;
    const gamepad = { ...DEFAULT_SETTINGS.gamepad, deadzone: 0.25, invertY: true };
    expect(saveSettings(st, { ...DEFAULT_SETTINGS, bindings, gamepad })).toBe(true);
    const loaded = loadSettings(st);
    expect(loaded.bindings.gear).toEqual(['F7']);
    expect(loaded.gamepad).toMatchObject({ deadzone: 0.25, invertY: true, enabled: true });
    expect(JSON.parse(st.getItem(SETTINGS_KEY)).bindings.gear).toEqual(['F7']);
  });
  it('fills defaults for old saves and compares nested settings by value', () => {
    const s = sanitizeSettings({ hudMode: 'FLIGHT' });
    expect(sameBindings(s.bindings, defaultBindings())).toBe(true);
    expect(s.gamepad).toEqual(DEFAULT_SETTINGS.gamepad);
    expect(sameSetting('bindings', defaultBindings(), defaultBindings())).toBe(true);
    expect(sameSetting('bindings', defaultBindings(), assignBinding(defaultBindings(), 'gear', 0, 'F7').bindings)).toBe(false);
    expect(sameSetting('gamepad', { ...DEFAULT_SETTINGS.gamepad }, DEFAULT_SETTINGS.gamepad)).toBe(true);
  });
});

describe('labels and the flight manual', () => {
  it('names keys for the screen', () => {
    expect(keyLabel('KeyW')).toBe('W');
    expect(keyLabel('Digit3')).toBe('3');
    expect(keyLabel('ArrowUp')).toBe('\u2191');
    expect(keyLabel('ShiftLeft')).toBe('SHIFT');
    expect(bindingLabel(defaultBindings(), 'pitchUp')).toBe('\u2191 / I');
    expect(bindingLabel({ gear: [] }, 'gear')).toBe('UNBOUND');
  });
  it('generates the manual from the live table, so it always matches the bindings', () => {
    const b = assignBinding(defaultBindings(), 'gear', 0, 'F7').bindings;
    const rows = helpRows(b);
    expect(rows.find((r) => r.id === 'gear').keys).toBe('F7');
    expect(rows.filter((r) => r.id).length).toBe(ACTIONS.length);
    expect(rows.some((r) => r.group === 'Always' && /ESC/.test(r.keys))).toBe(true);
    for (const id of ACTION_IDS) expect(canonicalCode(id)).toBe(ACTIONS.find((a) => a.id === id).defaults[0]);
  });
});
