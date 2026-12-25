// Player settings (state.settings): defaults, validation,
// persistence under `stellaris.settings.v1`, applying them to the page, and the settings panel.
// This module imports nothing from the runtime, so the pure part can be unit-tested in node.
import { defaultBindings, sanitizeBindings, sameBindings } from './input-bindings.js';
import { DEFAULT_GAMEPAD, sanitizeGamepad, sameGamepad } from './input-gamepad.js';

export const SETTINGS_KEY = 'stellaris.settings.v1';
export const HUD_MODES = ['CINEMATIC', 'FLIGHT', 'SIMULATION'];
export const QUALITY_TIERS = ['LOW', 'MEDIUM', 'HIGH', 'ULTRA', 'AUTO'];
export const COLOURBLIND_MODES = ['NONE', 'DEUTAN', 'PROTAN', 'TRITAN'];

export const DEFAULT_SETTINGS = Object.freeze({
  hudMode: 'FLIGHT',
  quality: 'AUTO',
  units: 'METRIC',
  reducedMotion: false,
  uiScale: 1,
  colourblind: 'NONE',
  masterVolume: 0.8,
  musicVolume: 0.7,
  sfxVolume: 1,
  invertPitch: false,
  mouseSensitivity: 1,
  bindings: Object.freeze(defaultBindings()), // action id -> key codes (input-bindings.js)
  gamepad: DEFAULT_GAMEPAD,                    // deadzone, sensitivity, invert axes (input-gamepad.js)
});

const num = (v, lo, hi, fallback) => {
  const x = Number(v);
  if ((typeof v !== 'number' && typeof v !== 'string') || v === '' || !Number.isFinite(x)) return fallback; // no arrays, objects or booleans
  return Math.min(hi, Math.max(lo, x));
};
const oneOf = (v, list, fallback) => (list.includes(v) ? v : fallback);
const upper = (v) => (typeof v === 'string' ? v.trim().toUpperCase() : v);

/** Any object (parsed JSON, partial, garbage) -> a complete, valid settings object. */
export function sanitizeSettings(raw, base = DEFAULT_SETTINGS) {
  const r = raw && typeof raw === 'object' ? raw : {};
  return {
    hudMode: oneOf(upper(r.hudMode), HUD_MODES, base.hudMode),
    quality: oneOf(upper(r.quality), QUALITY_TIERS, base.quality),
    units: 'METRIC',
    reducedMotion: typeof r.reducedMotion === 'boolean' ? r.reducedMotion : base.reducedMotion,
    uiScale: Math.round(num(r.uiScale, 0.8, 1.3, base.uiScale) * 20) / 20,
    colourblind: oneOf(upper(r.colourblind), COLOURBLIND_MODES, base.colourblind),
    masterVolume: num(r.masterVolume, 0, 1, base.masterVolume),
    musicVolume: num(r.musicVolume, 0, 1, base.musicVolume),
    sfxVolume: num(r.sfxVolume, 0, 1, base.sfxVolume),
    invertPitch: typeof r.invertPitch === 'boolean' ? r.invertPitch : base.invertPitch,
    mouseSensitivity: num(r.mouseSensitivity, 0.2, 3, base.mouseSensitivity),
    bindings: sanitizeBindings(r.bindings && typeof r.bindings === 'object' ? r.bindings : base.bindings),
    gamepad: sanitizeGamepad(r.gamepad, base.gamepad),
  };
}

/** Field equality: nested settings (bindings, gamepad) compare by value. */
export function sameSetting(key, a, b) {
  if (key === 'bindings') return sameBindings(a, b);
  if (key === 'gamepad') return sameGamepad(a, b);
  return a === b;
}

/** Next HUD mode in the cycle CINEMATIC -> FLIGHT -> SIMULATION -> CINEMATIC. */
export function nextHudMode(mode) {
  const i = HUD_MODES.indexOf(mode);
  return HUD_MODES[(i + 1) % HUD_MODES.length];
}

/** Read saved settings. A missing save starts from defaults, with reduced motion taken from the OS preference. */
export function loadSettings(storage, prefersReducedMotion = false) {
  const base = { ...DEFAULT_SETTINGS, reducedMotion: !!prefersReducedMotion };
  try {
    const txt = storage && storage.getItem(SETTINGS_KEY);
    if (!txt) return sanitizeSettings(null, base);
    return sanitizeSettings(JSON.parse(txt), base);
  } catch (e) {
    return sanitizeSettings(null, base);
  }
}

export function saveSettings(storage, settings) {
  try { storage && storage.setItem(SETTINGS_KEY, JSON.stringify(sanitizeSettings(settings))); return true; } catch (e) { return false; }
}

// ---------------------------------------------------------------- saved game data (ship builds, campaign)
// Everything read back from localStorage goes through these before the game touches it: a corrupt
// or hand-edited save must never stop the boot. Pure; `resolve` is ships.js resolveShipConfig (class kit rules).

export const BUILDS_KEY = 'stellaris_saved_builds_v1';
export const CONFIG_KEY = 'stellaris_active_config_v1';
export const CAMPAIGN_KEY = 'stellaris.campaign.v1';
export const MAX_BUILDS = 10;
export const NAME_MAX = 24; // the ship-name input's maxlength
const COLOUR_KEYS = ['primaryColor', 'secondaryColor', 'accentColor', 'engineColor', 'canopyColor'];
const OPTION_KEYS = ['wingStyle', 'wingtipStyle', 'hullDetail', 'finStyle', 'equipStyle', 'engineType', 'exhaustType', 'materialFinish'];
// Pre-V2 neon livery (slate + cyan, the NIGHT STALKER red): migrated to the class livery on load.
const LEGACY_NEON = new Set(['#1e293b', '#0f172a', '#00e5ff', '#00b4d8', '#ff2a55', '#fb7185', '#141923', '#090d14', '#0ea5e9', '#f1f5f9', '#334155']);
const HEX = /^#[0-9a-f]{6}$/i;
const isPlain = (o) => !!o && typeof o === 'object' && !Array.isArray(o);

/** A ship name: printable text only, upper case, at most NAME_MAX characters. */
export function sanitizeName(v, fallback = 'UNNAMED VESSEL') {
  if (typeof v !== 'string') return fallback;
  const s = v.replace(/[\u0000-\u001f\u007f<>]/g, '').trim().toUpperCase().slice(0, NAME_MAX);
  return s || fallback;
}

/** Parsed JSON -> a complete, valid ship config, or null when it is not an object at all. */
export function sanitizeShipConfig(raw, resolve) {
  if (!isPlain(raw)) return null;
  const pick = { shipClass: typeof raw.shipClass === 'string' ? raw.shipClass.toUpperCase() : undefined };
  for (const k of OPTION_KEYS) if (typeof raw[k] === 'string' && raw[k].length <= 32) pick[k] = raw[k];
  const legacy = COLOUR_KEYS.some((k) => typeof raw[k] === 'string' && LEGACY_NEON.has(raw[k].toLowerCase()));
  if (!legacy) for (const k of COLOUR_KEYS) if (typeof raw[k] === 'string' && HEX.test(raw[k])) pick[k] = raw[k];
  if (legacy) delete pick.materialFinish; // the whole V1 livery goes, finish included
  const dp = Number(raw.decalPattern);
  if (Number.isInteger(dp) && dp >= 0 && dp <= 9) pick.decalPattern = dp;
  const out = resolve ? resolve(pick) : { ...pick };
  out.shipName = sanitizeName(raw.shipName);
  if (typeof raw.registration === 'string' && raw.registration.length <= 16) out.registration = raw.registration;
  for (const k of COLOUR_KEYS) if (!HEX.test(out[k] || '')) delete out[k];
  return out;
}

/** Parsed JSON -> an array of at most MAX_BUILDS valid configs (bad entries dropped). */
export function sanitizeSavedBuilds(raw, resolve) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const b of raw) {
    const c = sanitizeShipConfig(b, resolve);
    if (c) out.push(c);
    if (out.length >= MAX_BUILDS) break;
  }
  return out;
}

/** Campaign save (missions.js): { done: string[], credits: number >= 0, seenCrawl: bool }, or null if unusable. */
export function sanitizeCampaign(raw) {
  if (!isPlain(raw)) return null;
  const done = Array.isArray(raw.done) ? [...new Set(raw.done.filter((x) => typeof x === 'string' && x.length <= 40))].slice(0, 64) : [];
  const c = Number(raw.credits);
  return { done, credits: Number.isFinite(c) && c >= 0 ? Math.min(1e9, Math.floor(c)) : 0, seenCrawl: raw.seenCrawl === true };
}

/** Read and parse one key; returns undefined when missing and null when unreadable. */
export function readJSON(storage, key) {
  try {
    const txt = storage && storage.getItem(key);
    if (txt == null) return undefined;
    if (txt.length > 200000) return null; // nothing the game writes is this large
    return JSON.parse(txt);
  } catch (e) { return null; }
}

// ---------------------------------------------------------------- runtime (only called from initX / event handlers)

const listeners = new Set();
/** Run `fn(settings, changedKeys)` after every settings change. Returns an unsubscribe function. */
export function onSettingsChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

let ctx = null; // { state, renderer, rendererModule, storage }

function osReducedMotion() {
  try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; }
}

function safeStorage() {
  try { return window.localStorage; } catch (e) { return null; }
}

/** Create state.settings (idempotent). Safe to call before the DOM is ready. */
export function ensureSettings(state) {
  if (!state.settings) state.settings = loadSettings(safeStorage(), osReducedMotion());
  return state.settings;
}

/** Push the settings into the page, the legacy state flags and (when present) the renderer. */
export function applySettings(changed) {
  if (!ctx) return;
  const s = ctx.state.settings, root = document.documentElement;
  root.dataset.hudMode = s.hudMode;
  root.dataset.cb = s.colourblind;
  root.classList.toggle('reduced-motion', s.reducedMotion);
  root.style.setProperty('--ui-scale', String(s.uiScale));
  ctx.state.reducedMotion = s.reducedMotion; // the frame loop reads the legacy flag
  if (!changed || changed.includes('quality')) applyQualityTier(s.quality);
  for (const fn of listeners) { try { fn(s, changed || Object.keys(s)); } catch (e) { console.warn('[settings] listener failed', e); } }
}

function applyQualityTier(tier) {
  const r = ctx.renderer, mod = ctx.rendererModule;
  try {
    if (r && typeof r.applyQuality === 'function') r.applyQuality(tier);
    else if (mod && typeof mod.applyQuality === 'function') mod.applyQuality(tier);
  } catch (e) { console.warn('[settings] applyQuality failed', e); }
}

/** Change some settings, persist, apply. Unknown keys and invalid values are dropped by sanitizeSettings. */
export function updateSettings(patch) {
  if (!ctx) return null;
  const before = ctx.state.settings;
  const next = sanitizeSettings({ ...before, ...patch }, before);
  const changed = Object.keys(next).filter((k) => !sameSetting(k, next[k], before[k]));
  Object.assign(before, next); // keep the same object: other modules may hold a reference
  if (!changed.length) return before;
  saveSettings(ctx.storage, before);
  applySettings(changed);
  return before;
}

export const cycleHudMode = () => updateSettings({ hudMode: nextHudMode(ctx ? ctx.state.settings.hudMode : 'FLIGHT') });

/** Wire settings into the page: called once from initUI. `rendererModule` is the engine/renderer.js namespace. */
export function initSettings({ state, renderer, rendererModule }) {
  ctx = { state, renderer, rendererModule, storage: safeStorage() };
  ensureSettings(state);
  bindPanel();
  applySettings(null);
  // The diagnostics overlay's "Use Low quality" goes through the settings, so the choice persists across reloads.
  if (renderer) renderer.onQualityRequest = (tier) => { updateSettings({ quality: String(tier).toUpperCase() }); syncPanel(); return true; };
}

// ---------------------------------------------------------------- settings panel (markup lives in game.html)

const PCT = (v) => Math.round(v * 100) + '%';
const FIELDS = [
  { key: 'hudMode', id: 'set-hud-mode', kind: 'select' },
  { key: 'quality', id: 'set-quality', kind: 'select' },
  { key: 'masterVolume', id: 'set-master', kind: 'range', fmt: PCT },
  { key: 'musicVolume', id: 'set-music', kind: 'range', fmt: PCT },
  { key: 'sfxVolume', id: 'set-sfx', kind: 'range', fmt: PCT },
  { key: 'invertPitch', id: 'set-invert-pitch', kind: 'check' },
  { key: 'mouseSensitivity', id: 'set-sensitivity', kind: 'range', fmt: (v) => v.toFixed(2) + '×' },
  { key: 'reducedMotion', id: 'set-reduced-motion', kind: 'check' },
  { key: 'uiScale', id: 'set-ui-scale', kind: 'range', fmt: PCT },
  { key: 'colourblind', id: 'set-colourblind', kind: 'select' },
];

let lastFocus = null;

export function openSettings() {
  const m = document.getElementById('settings-modal');
  if (!m) return;
  lastFocus = document.activeElement;
  syncPanel();
  m.classList.add('open');
  m.setAttribute('aria-hidden', 'false');
  const first = m.querySelector('select, input, button');
  if (first) first.focus();
}

const closeListeners = new Set();
/** Run `fn()` whenever the settings dialog closes (the controls section abandons a rebinding in progress). */
export function onSettingsClosed(fn) { closeListeners.add(fn); return () => closeListeners.delete(fn); }

export function closeSettings() {
  const m = document.getElementById('settings-modal');
  if (!m || !m.classList.contains('open')) return false;
  for (const fn of closeListeners) { try { fn(); } catch (e) { console.warn('[settings] close listener failed', e); } }
  m.classList.remove('open');
  m.setAttribute('aria-hidden', 'true');
  if (lastFocus && lastFocus.focus) lastFocus.focus();
  return true;
}

export const settingsOpen = () => { const m = document.getElementById('settings-modal'); return !!(m && m.classList.contains('open')); };

function syncPanel() {
  const s = ctx.state.settings;
  for (const f of FIELDS) {
    const el = document.getElementById(f.id);
    if (!el) continue;
    if (f.kind === 'check') el.checked = !!s[f.key];
    else el.value = String(s[f.key]);
    const out = document.getElementById(f.id + '-val');
    if (out && f.fmt) out.textContent = f.fmt(s[f.key]);
  }
}

function bindPanel() {
  const m = document.getElementById('settings-modal');
  if (!m) return;
  for (const f of FIELDS) {
    const el = document.getElementById(f.id);
    if (!el) continue;
    const evt = f.kind === 'range' ? 'input' : 'change';
    el.addEventListener(evt, () => {
      const v = f.kind === 'check' ? el.checked : f.kind === 'range' ? Number(el.value) : el.value;
      updateSettings({ [f.key]: v });
      const out = document.getElementById(f.id + '-val');
      if (out && f.fmt) out.textContent = f.fmt(ctx.state.settings[f.key]);
    });
  }
  const reset = document.getElementById('btn-settings-reset');
  if (reset) reset.addEventListener('click', () => { updateSettings({ ...DEFAULT_SETTINGS, reducedMotion: osReducedMotion() }); syncPanel(); });
  const close = document.getElementById('btn-settings-close');
  if (close) close.addEventListener('click', closeSettings);
  m.addEventListener('click', (e) => { if (e.target === m) closeSettings(); });
  // Keep Tab inside the open dialog.
  m.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    const items = [...m.querySelectorAll('select, input, button')].filter((x) => !x.disabled && x.offsetParent !== null);
    if (!items.length) return;
    const first = items[0], last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });
  onSettingsChange(() => { if (settingsOpen()) syncPanel(); });
}
