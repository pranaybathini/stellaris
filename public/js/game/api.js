// window.STELLARIS: the API that missions.js, the optional systems and the browser tests use.
import { computeEffectiveStats } from './ships.js';
import { STAR_SYSTEMS } from './systems-data.js';
import { BASES } from './universe.js';
import { audio, camera, hooks, originShift, renderer, scene, state } from './core.js';
import { abortHyperdrive, currentSystem3D, engageHyperdrive, loadStarSystem, rebuildShip, setMode, setTarget } from './state.js';
import { toggleFlightAssist } from './ui.js';
import { gravityAt } from './environment.js';
import { apiDamage, apiRepair, hullHP, solids } from './collision.js';
import { ap, assignPad, landedPad, nav2, nearestPad, padForBase, padOf, pick, thalassa } from './nav.js';
import { animate } from './loop.js';
import { FL, cycleTarget, dropCruise, setGearDown, toggleCruise } from './flight.js';
import { BUILDS_KEY, CAMPAIGN_KEY, CONFIG_KEY, SETTINGS_KEY } from './settings.js';
import { PROBLEMS, collectDiagnostics, showDiagnostics } from '../platform/gl-health.js';

// Called by main.js at the end of the boot sequence.
export function installApi() {
  if (audio.bindState) audio.bindState(state);
  window.STELLARIS = {
    animate,
    state,
    setMode,
    engageHyperdrive,
    abortHyperdrive,
    loadStarSystem,
    rebuildShip,
    // used by the mission layer (missions.js)
    hooks, camera, scene, audio, renderer, originShift, nav2, ap, BASES, STAR_SYSTEMS,
    get system() { return currentSystem3D; },
    get hull() { return hullHP; },
    solids, padOf, thalassa, gravityAt, setTarget, toggleFlightAssist,
    // world: stations of the loaded system, numbered pads (metres, system frame)
    get stations() { return (currentSystem3D && currentSystem3D.userData.stations) || {}; },
    padForBase, assignPad, landedPad, nearestPad,
    pickBase: (i) => pick(i, true),
    stats: () => computeEffectiveStats(state.shipConfig, state.power),
    damage(amount) { apiDamage(amount); },
    repair() { apiRepair(); },
    // ship-sim flight (ARCHITECTURE.md state.flight); speeds m/s, distances m
    get flight() { return state.flight; },
    get sim() { return FL.sim; },
    setGear: (down) => setGearDown(down),
    cruise: () => toggleCruise(state.flight),
    dropCruise,
    nextTarget: () => cycleTarget(state.flight)
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Script errors: a boot failure or a frame loop that keeps throwing shows the platform diagnostics
// overlay instead of a silent black canvas. The overlay offers "Reset saved data" because a bad save is the likely cause.
// Every save the game writes starts with 'stellaris', so a reset clears them all.
const saveKeys = () => Object.keys(localStorage).filter((k) => k.startsWith('stellaris'));
if (!PROBLEMS['script-error']) {
  PROBLEMS['script-error'] = {
    severity: 'fatal',
    title: 'The game hit a script error',
    summary: 'Something in the game code failed, so the 3D view stopped. Saved data from an older version is the most common cause.',
    steps: ['Press Reset saved data to start fresh: settings, ships and progress are cleared and the page reloads.', 'If it happens again, copy the diagnostics and report it.'],
  };
}
let _shown = false;
export function showScriptError(err, stage = 'boot') {
  console.error(`[stellaris] ${stage} failed`, err);
  if (_shown || typeof document === 'undefined' || !document.body) return null;
  _shown = true;
  let h = null;
  try {
    const report = collectDiagnostics({ skipSupportProbe: true });
    report.problem = 'script-error';
    h = showDiagnostics(document.body, report, { dismissible: true });
    const pre = h.element.querySelector('.glh-details pre');
    const msg = `\nScript error during ${stage}: ${err && err.message ? err.message : String(err)}\n${String(err && err.stack || '').split('\n').slice(0, 6).join('\n')}`;
    if (pre) pre.textContent += msg;
    const actions = h.element.querySelector('.glh-actions');
    if (actions) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'glh-btn glh-btn-primary'; b.textContent = 'Reset saved data';
      b.addEventListener('click', () => { try { for (const k of saveKeys()) localStorage.removeItem(k); } catch (e) { /* storage blocked */ } location.reload(); });
      actions.insertBefore(b, actions.firstChild);
    }
  } catch (e) { console.error('[stellaris] diagnostics overlay failed', e); }
  return h;
}
