// Living universe entry: civilian traffic, the world event director and contextual radio. Boots once
// window.STELLARIS exists (main.js publishes it at the end of its boot), attaches through hooks.update and hooks.hud,
// and reads the rest of the game only through public state. Safe to import more than once.
//
// window.STELLARIS.life = {
//   traffic: { list(), nearest(pos), setEnabled(on), stats },
//   events:  { state, active, trigger(id), cancel(), markers },
//   radio:   { say(category, opts), history },
//   settings: { get(), set(patch) }, weather: { base, storm, windKt, dir }
// }
import { createTraffic } from './traffic.js';
import { createContext } from './context.js';
import { createRadio } from './radio.js';
import { createLifeUi } from './ui.js';
import { createWorldEvents } from './world-events.js';
import { createLifeHud } from './hud.js';
import { loadLife, saveLife, sanitizeLife } from './settings.js';

const SEED = 'stellaris-life-v1';

function storage(win) { try { return win.localStorage; } catch (e) { return null; } }

function linkCss(doc) {
  if (doc.getElementById('life-css')) return;
  const l = doc.createElement('link');
  l.id = 'life-css'; l.rel = 'stylesheet'; l.href = new URL('../../css/life.css', import.meta.url).href;
  doc.head.appendChild(l);
}

function start(win) {
  const S = win.STELLARIS, doc = win.document, store = storage(win);
  let settings = loadLife(store);
  const getSettings = () => settings;
  const holder = { c: null };
  linkCss(doc);

  const traffic = createTraffic(S, { seed: SEED });
  traffic.setEnabled(settings.traffic);
  const read = createContext(S, { seed: SEED, storage: store });
  const ui = createLifeUi(doc, { getSettings, setSettings: (p) => api.settings.set(p) });
  const radio = createRadio(S, { seed: SEED, traffic, ui, getSettings });
  const life = { weather: { base: 'Azure Deep Port', storm: false, windKt: 0, dir: '' } };
  S.life = life;
  const events = createWorldEvents(S, { seed: SEED, level: settings.worldEvents, context: holder, traffic, radio, ui });
  const hud = createLifeHud(S, { events, traffic, context: holder });

  const api = Object.assign(life, {
    traffic: {
      list: () => traffic.list(), nearest: (p) => traffic.nearest(p),
      setEnabled: (on) => traffic.setEnabled(on), get stats() { return { ...traffic.stats }; }, model: traffic.model, toSim: traffic.toSim, toLocal: traffic.toLocal,
      /** A site's frame rotation (site -> system), or null when the site is not in the loaded system. */
      frame: (site) => { const s = traffic.sites[site]; return s && s.bound ? { ...s.q } : null; },
    },
    events: {
      get state() { return events.director.state; }, get active() { return events.director.active; },
      trigger: (id) => events.trigger(id, holder.c), cancel: () => events.cancel(), markers: events.markers,
    },
    radio: { say: (cat, opts) => radio.say(cat, opts), history: radio.history, watch: radio.watch },
    settings: {
      get: () => ({ ...settings }),
      set(patch) {
        settings = sanitizeLife({ ...settings, ...(patch || {}) });
        saveLife(store, settings);
        events.director.setLevel(settings.worldEvents);
        traffic.setEnabled(settings.traffic);
        radio.applyVolume();
        return { ...settings };
      },
    },
  });
  Object.defineProperty(api, 'context', { get: () => holder.c, enumerable: true });

  let settingsTry = 0;
  function update(dt, time) {
    const c = holder.c = read(dt);
    traffic.update(dt, time);
    events.update(dt, c);
    radio.update(dt, c);
    const st = S.state, photo = st.flight && st.flight.camera && st.flight.camera.hudHidden;
    ui.update(dt, st.mode === 'flight' && !photo);
    if (settingsTry < 40 && ++settingsTry % 4 === 0 && ui.injectSettings()) settingsTry = 99;
  }
  S.hooks.update.push(update);
  S.hooks.hud.push(hud);
  return api;
}

/** Attach the living universe to window.STELLARIS. Returns true once booted (or already booted). */
export function boot(win = typeof window !== 'undefined' ? window : null) {
  if (!win) return false;
  const S = win.STELLARIS;
  if (!S || !S.hooks || !S.state || !win.document || !win.document.body) return false;
  if (S.life && S.life.traffic) return true;
  try { start(win); } catch (e) { console.error('[life] failed to start; the game runs without it', e); S.life = { failed: true }; }
  return true;
}

if (typeof window !== 'undefined' && !boot(window)) {
  let tries = 0;
  const t = setInterval(() => { if (boot(window) || ++tries > 600) clearInterval(t); }, 50);
}
