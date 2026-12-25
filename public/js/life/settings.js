// Living-universe settings. state.settings drops unknown keys (game/settings.js sanitizeSettings), so these live in
// their own save under `stellaris.life.v1`. Pure apart from the storage object passed in.

export const LIFE_KEY = 'stellaris.life.v1';
export const EVENT_LEVELS = ['OFF', 'CALM', 'LIVELY'];
/** World events setting: the event budget refills at x0, x1 or x1.5. */
export const EVENT_MULT = { OFF: 0, CALM: 1, LIVELY: 1.5 };
export const DEFAULT_LIFE = Object.freeze({ worldEvents: 'CALM', radioVolume: 0.8, subtitles: true, traffic: true });

/** Any value -> a complete, valid life settings object. */
export function sanitizeLife(raw) {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const lvl = typeof r.worldEvents === 'string' ? r.worldEvents.trim().toUpperCase() : '';
  const v = typeof r.radioVolume === 'number' && Number.isFinite(r.radioVolume) ? Math.min(1, Math.max(0, r.radioVolume)) : DEFAULT_LIFE.radioVolume;
  return {
    worldEvents: EVENT_LEVELS.includes(lvl) ? lvl : DEFAULT_LIFE.worldEvents,
    radioVolume: Math.round(v * 100) / 100,
    subtitles: typeof r.subtitles === 'boolean' ? r.subtitles : DEFAULT_LIFE.subtitles,
    traffic: typeof r.traffic === 'boolean' ? r.traffic : DEFAULT_LIFE.traffic,
  };
}

export function loadLife(storage) {
  try {
    const t = storage && storage.getItem(LIFE_KEY);
    return sanitizeLife(t ? JSON.parse(t) : null);
  } catch (e) { return sanitizeLife(null); }
}

export function saveLife(storage, s) {
  try { if (storage) storage.setItem(LIFE_KEY, JSON.stringify(sanitizeLife(s))); return true; } catch (e) { return false; }
}
