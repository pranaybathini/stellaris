// STELLARIS entry point: evaluates the module graph, runs the boot sequence in order,
// then exposes window.STELLARIS. missions.js is a deferred classic script after this module in game.html,
// so it runs once this module (and therefore the whole game) has finished evaluating.
// Any boot error shows the diagnostics overlay instead of leaving a silent black canvas.
import { THREE } from './engine/three.js';
import { hangarGroup, spaceGroup, state } from './game/core.js';
import { loadSavedState, loadStarSystem, rebuildShip } from './game/state.js';
import { initUI } from './game/ui.js';
import { initHud, resizeCanvases } from './game/hud.js';
import { initEnvironment } from './game/environment.js';
import { initCollision } from './game/collision.js';
import { initNav } from './game/nav.js';
import { animate, framesDrawn } from './game/loop.js';
import { installApi, showScriptError } from './game/api.js';
import { CAMPAIGN_KEY, readJSON, sanitizeCampaign } from './game/settings.js';

window.THREE = THREE;
window.__stellarisBoot = true; // the module graph evaluated (game.html's boot guard checks this)

// Errors before the first finished frame mean the game never came up: explain instead of staying black.
const early = (e) => { if (framesDrawn() === 0) showScriptError(e && (e.error || e.reason) || e, 'startup'); };
window.addEventListener('error', early);
window.addEventListener('unhandledrejection', early);

/** missions.js reads the campaign save itself; repair it first so a corrupt value cannot break the mission layer. */
function repairCampaign() {
  try {
    const raw = readJSON(localStorage, CAMPAIGN_KEY);
    if (raw === undefined) return;
    const ok = sanitizeCampaign(raw);
    if (ok) localStorage.setItem(CAMPAIGN_KEY, JSON.stringify(ok)); else localStorage.removeItem(CAMPAIGN_KEY);
  } catch (e) { /* storage blocked: missions.js starts fresh */ }
}

try {
  // Boot side effects, in order: later steps rely on what earlier ones put in the document.
  initHud();         // window 'resize' -> resizeCanvases
  initEnvironment(); // atmosphere label + entry glow overlays
  initCollision();   // proximity warning + hit flash overlays
  initNav();         // landing marker, navigation panel, its listeners, restore the selected base

  // Boot STELLARIS
  repairCampaign();
  loadSavedState();
  initUI();
  rebuildShip();
  loadStarSystem(state.currentSystemId);
  hangarGroup.visible = true; spaceGroup.visible = false; // boot is the hangar: no asteroids inside it
  resizeCanvases();
  requestAnimationFrame(animate);

  // Expose API for automated testing / inspection
  installApi();

  // Optional layers load after the core game is up; a failure in either leaves the game playable.
  import('./career/index.js').catch((e) => console.error('[career] did not load', e));
  import('./journey/index.js').then((m) => m.boot(window)).catch((e) => console.error('[journey] did not load', e));
  import('./life/index.js').then((m) => m.boot(window)).catch((e) => console.error('[life] did not load', e));
  import('./discovery/index.js').then((m) => m.boot(window)).catch((e) => console.error('[discovery] did not load', e));
} catch (e) {
  showScriptError(e, 'boot');
  try { installApi(); } catch (e2) { /* the overlay already explains */ }
}
