import { describe, it, expect } from 'vitest';
import {
  DEFAULT_SETTINGS, sanitizeSettings, loadSettings, saveSettings, nextHudMode, SETTINGS_KEY,
  sanitizeName, sanitizeShipConfig, sanitizeSavedBuilds, sanitizeCampaign, readJSON, MAX_BUILDS, NAME_MAX,
} from '../../../public/js/game/settings.js';
import { resolveShipConfig, SHIP_CLASSES } from '../../../public/js/game/ships.js';

const memStorage = (init = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m };
};

describe('settings validation', () => {
  it('turns garbage into a complete, valid settings object', () => {
    for (const raw of [null, undefined, 42, 'x', [], { hudMode: 42, quality: {}, uiScale: 'abc', masterVolume: true }]) {
      expect(sanitizeSettings(raw)).toEqual(DEFAULT_SETTINGS);
    }
  });
  it('clamps numbers, rejects arrays and booleans, and matches enums case-insensitively', () => {
    const s = sanitizeSettings({ uiScale: 9, masterVolume: '0.3', sfxVolume: -2, mouseSensitivity: [2], quality: ' ultra ', hudMode: 'simulation', colourblind: 'tritan' });
    expect(s).toMatchObject({ uiScale: 1.3, masterVolume: 0.3, sfxVolume: 0, mouseSensitivity: 1, quality: 'ULTRA', hudMode: 'SIMULATION', colourblind: 'TRITAN' });
    expect(sanitizeSettings({ uiScale: 1.07 }).uiScale).toBe(1.05);
    expect(sanitizeSettings({ units: 'IMPERIAL' }).units).toBe('METRIC');
  });
  it('loads from storage safely and round-trips a save', () => {
    expect(loadSettings(memStorage({ [SETTINGS_KEY]: 'not json' }))).toEqual(DEFAULT_SETTINGS);
    expect(loadSettings(memStorage(), true).reducedMotion).toBe(true);
    const throwing = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
    expect(loadSettings(throwing)).toEqual(DEFAULT_SETTINGS);
    expect(saveSettings(throwing, DEFAULT_SETTINGS)).toBe(false);
    const st = memStorage();
    expect(saveSettings(st, { ...DEFAULT_SETTINGS, hudMode: 'CINEMATIC', junk: 1 })).toBe(true);
    expect(JSON.parse(st.getItem(SETTINGS_KEY))).not.toHaveProperty('junk');
    expect(loadSettings(st).hudMode).toBe('CINEMATIC');
  });
  it('cycles HUD modes, recovering from unknown values', () => {
    expect(nextHudMode('CINEMATIC')).toBe('FLIGHT');
    expect(nextHudMode('SIMULATION')).toBe('CINEMATIC');
    expect(nextHudMode('??')).toBe('CINEMATIC');
  });
});

describe('saved ship data validation', () => {
  it('readJSON separates missing, unreadable and valid values', () => {
    const st = memStorage({ a: '{"x":1}', b: '{{{', c: 'x'.repeat(200001) });
    expect(readJSON(st, 'a')).toEqual({ x: 1 });
    expect(readJSON(st, 'b')).toBeNull();
    expect(readJSON(st, 'c')).toBeNull();
    expect(readJSON(st, 'missing')).toBeUndefined();
    expect(readJSON({ getItem() { throw new Error('denied'); } }, 'a')).toBeNull();
  });
  it('sanitizeName strips markup and control characters and caps the length', () => {
    expect(sanitizeName('<img src=x onerror=1>')).toBe('IMG SRC=X ONERROR=1');
    expect(sanitizeName('a\u0000b\nc')).toBe('ABC');
    expect(sanitizeName('W'.repeat(4000))).toHaveLength(NAME_MAX);
    expect(sanitizeName(42)).toBe('UNNAMED VESSEL');
    expect(sanitizeName('   ')).toBe('UNNAMED VESSEL');
  });
  it('rejects non-objects and repairs bad fields to the class kit', () => {
    for (const raw of [null, 'hello', 3, [], [1, 2]]) expect(sanitizeShipConfig(raw, resolveShipConfig)).toBeNull();
    const c = sanitizeShipConfig({ shipClass: 'nope', primaryColor: 'red;}', wingStyle: 'X'.repeat(50), decalPattern: 99, shipName: 'ok' }, resolveShipConfig);
    expect(c.shipClass).toBe('NOVA');
    expect(c.primaryColor).toBe(SHIP_CLASSES.NOVA.defaults.primaryColor);
    expect(c.wingStyle).toBe(SHIP_CLASSES.NOVA.defaults.wingStyle);
    expect(c.decalPattern).toBe(SHIP_CLASSES.NOVA.defaults.decalPattern);
    expect(c.shipName).toBe('OK');
  });
  it('keeps valid custom colours but migrates the V1 neon livery to the class livery', () => {
    const custom = sanitizeShipConfig({ shipClass: 'WRAITH', primaryColor: '#123456' }, resolveShipConfig);
    expect(custom.primaryColor).toBe('#123456');
    const neon = sanitizeShipConfig({ shipClass: 'NOVA', primaryColor: '#123456', accentColor: '#00E5FF' }, resolveShipConfig);
    expect(neon.primaryColor).toBe(SHIP_CLASSES.NOVA.defaults.primaryColor);
    expect(neon.accentColor).toBe(SHIP_CLASSES.NOVA.defaults.accentColor);
  });
  it('sanitizeSavedBuilds drops bad entries and caps the list', () => {
    expect(sanitizeSavedBuilds({}, resolveShipConfig)).toEqual([]);
    expect(sanitizeSavedBuilds('"hello"', resolveShipConfig)).toEqual([]);
    expect(sanitizeSavedBuilds([null, 4, { shipName: 'A' }], resolveShipConfig).map((b) => b.shipName)).toEqual(['A']);
    expect(sanitizeSavedBuilds(Array.from({ length: 30 }, () => ({})), resolveShipConfig)).toHaveLength(MAX_BUILDS);
  });
  it('sanitizeCampaign keeps a usable campaign and repairs the rest', () => {
    expect(sanitizeCampaign('x')).toBeNull();
    expect(sanitizeCampaign({ done: 'x', credits: 'lots', seenCrawl: 'yes' })).toEqual({ done: [], credits: 0, seenCrawl: false });
    expect(sanitizeCampaign({ done: ['m1', 'm1', 7, 'm2'], credits: 1234.9, seenCrawl: true })).toEqual({ done: ['m1', 'm2'], credits: 1234, seenCrawl: true });
    expect(sanitizeCampaign({ credits: 1e99 }).credits).toBe(1e9);
    expect(sanitizeCampaign({ credits: -5 }).credits).toBe(0);
  });
});
