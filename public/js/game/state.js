// Persistence and top-level actions: saved state, ship rebuild, star-system load, mode switching, hyperdrive engage/abort,
// target selection. Owns the live bindings currentSystem3D and playerShip (read them via import; only this module assigns them).
import { buildSpacecraftMesh } from './ship-builder.js';
import { resolveShipConfig } from './ships.js';
import { BUILDS_KEY, CONFIG_KEY, MAX_BUILDS, readJSON, sanitizeName, sanitizeSavedBuilds, sanitizeShipConfig } from './settings.js';
import { STAR_SYSTEMS } from './systems-data.js';
import { buildStarSystemGroup } from './universe.js';
import { audio, hangarGroup, hudCanvas, hyperTunnel, originShift, renderer, scene, spaceGroup, state } from './core.js';
import { updateFlightScannerUI, updateGalaxyDetailsUI, updateHangarUI, updateHyperspaceChecklistUI, updateSystemsUI, updateTopBarUI } from './panels.js';
import { resizeCanvases } from './hud.js';
import { unrebase } from './environment.js';
import { pushOut } from './collision.js';
import { ap, nav2 } from './nav.js';
import { resyncPosition, setSystem } from './flight.js';

export let currentSystem3D = null;
export let playerShip = null;

// Load Saved State from LocalStorage. Every value is validated (settings.js) so a corrupt save can never stop the boot.
export function loadSavedState(storage = safeStorage()) {
  const cfg = sanitizeShipConfig(readJSON(storage, CONFIG_KEY), resolveShipConfig);
  if (cfg) { for (const k of Object.keys(state.shipConfig)) delete state.shipConfig[k]; Object.assign(state.shipConfig, cfg); }
  state.savedBuilds = sanitizeSavedBuilds(readJSON(storage, BUILDS_KEY), resolveShipConfig);
  if (state.savedBuilds.length === 0) state.savedBuilds = seedBuilds(state.shipConfig);
}

/** First-run hangar builds: the class liveries from the art spec (ships.js defaults), no legacy neon. */
export function seedBuilds(active) {
  const seed = (cls, name) => ({ ...resolveShipConfig({ shipClass: cls }), shipName: name });
  return [
    { ...resolveShipConfig(active), shipName: active.shipName || 'ASTRAL VANGUARD' },
    seed('WRAITH', 'NIGHT STALKER'),
    seed('SPECTRE', 'CHRONOS NEEDLE'),
  ];
}

function safeStorage() { try { return window.localStorage; } catch (e) { return null; } }

export function persistState() {
  try {
    if (state.savedBuilds.length > MAX_BUILDS) state.savedBuilds.length = MAX_BUILDS;
    localStorage.setItem(CONFIG_KEY, JSON.stringify(state.shipConfig));
    localStorage.setItem(BUILDS_KEY, JSON.stringify(state.savedBuilds));
  } catch (e) {}
}

export function pushUndo() {
  state.undoStack.push(JSON.parse(JSON.stringify(state.shipConfig)));
  if (state.undoStack.length > 20) state.undoStack.shift();
}

/** Free the GPU buffers of a group leaving the scene (shared geometry simply re-uploads on its next draw). */
function releaseGpu(obj) {
  try { if (renderer && typeof renderer.disposeObject === 'function') renderer.disposeObject(obj); } catch (e) { console.warn('[state] disposeObject failed', e); }
}

// Rebuild 3D Player Spacecraft
export function rebuildShip() {
  if (playerShip) {
    scene.remove(playerShip);
    releaseGpu(playerShip);
  }
  try {
    playerShip = buildSpacecraftMesh(state.shipConfig);
  } catch (e) { // a config the builder cannot make (should not happen after validation): fall back to the class default
    console.warn('[ship] build failed, using the class default', e);
    const name = sanitizeName(state.shipConfig && state.shipConfig.shipName);
    state.shipConfig = { ...resolveShipConfig({ shipClass: state.shipConfig && state.shipConfig.shipClass }), shipName: name };
    playerShip = buildSpacecraftMesh(state.shipConfig);
  }
  playerShip.useQuaternion = true;
  scene.add(playerShip);
  updateHangarUI();
  updateSystemsUI();
  persistState();
}

// Load 3D Star System Environment
export function loadStarSystem(sysId) {
  state.currentSystemId = sysId;
  const sysData = STAR_SYSTEMS.find(s => s.id === sysId) || STAR_SYSTEMS[0];
  if (currentSystem3D) {
    spaceGroup.remove(currentSystem3D);
    releaseGpu(currentSystem3D);
  }
  currentSystem3D = buildStarSystemGroup(sysData);
  originShift.x = originShift.y = originShift.z = 0; ap.on = false; nav2.s = 'SPACEFLIGHT';
  spaceGroup.add(currentSystem3D);
  setSystem(sysData); resyncPosition(); // ship-sim: new bodies; state.shipPos is authoritative after the origin reset

  // Ensure target system is distinct from current system
  if (state.targetSystemId === sysId) {
    const nextIdx = (STAR_SYSTEMS.findIndex(s => s.id === sysId) + 1) % STAR_SYSTEMS.length;
    state.targetSystemId = STAR_SYSTEMS[nextIdx].id;
  }

  updateTopBarUI();
  updateFlightScannerUI();
  updateGalaxyDetailsUI(state.targetSystemId);
}

// Switch Experience Mode ('hangar' | 'flight' | 'hyperspace' | 'galaxy' | 'systems')
export function setMode(newMode) {
  const prev = state.mode;
  state.mode = newMode;
  if ((newMode === 'flight' || newMode === 'hyperspace') && (prev === 'hangar' || prev === 'systems')) state.throttle = 0; // launch with the lever at zero
  clearInputs(state);
  hudCanvas.style.display = (newMode === 'flight' || newMode === 'hyperspace') ? 'block' : 'none';
  audio.playBeep(660, 0.06, 'sine', 0.04);

  document.querySelectorAll('.mode-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.mode === newMode);
  });
  document.querySelectorAll('.mode-panel').forEach(panel => {
    panel.classList.toggle('active', panel.id === 'panel-' + newMode);
  });

  if (newMode === 'hangar') {
    hangarGroup.visible = true;
    spaceGroup.visible = false;
    unrebase(); state.shipPos.set(0, 0, 0); pushOut(25); state.shipVel.set(0, 0, 0);
    state.shipEuler.set(0, 0, 0);
    state.shipQuat.setFromEuler(state.shipEuler);
    playerShip.position.set(0, 0, 0);
    playerShip.quaternion.copy(state.shipQuat);
  } else if (newMode === 'systems') {
    hangarGroup.visible = true;
    spaceGroup.visible = false;
    unrebase(); state.shipPos.set(0, 0, 0); pushOut(25); state.shipVel.set(0, 0, 0);
    playerShip.position.set(0, 0, 0);
    updateSystemsUI();
  } else {
    hangarGroup.visible = false;
    spaceGroup.visible = true;
  }

  if (newMode === 'galaxy') {
    resizeCanvases();
    updateGalaxyDetailsUI(state.targetSystemId);
  }
  if (newMode === 'hyperspace') {
    updateHyperspaceChecklistUI();
  }
}

/** Release every held key, the touch stick and the touch buttons (mode change, blur, hidden tab, pointer cancel). */
export function clearInputs(st = state) {
  for (const k in st.keys) st.keys[k] = false;
  st.touchStick.active = false; st.touchStick.x = 0; st.touchStick.y = 0;
  st.touchBrake = false;
}

// Initiate 8-Stage Hyperspace Jump Sequence
export function engageHyperdrive() {
  if (state.hsStage >= 1 && state.hsStage <= 7) return; // Prevent accidental retriggering
  audio.playHyperSweep(true);
  if (state.mode === 'hangar' || state.mode === 'galaxy' || state.mode === 'systems') {
    setMode('flight');
  }
  state.hsStage = 1;
  state.hsElapsed = 0;
  state.hsDestId = state.targetSystemId; // fixed for the whole jump (the stage 7 load moves targetSystemId on)
  state.hsAborted = false;
  document.getElementById('hyperspace-banner').style.display = 'flex';
  document.getElementById('hs-abort-btn').style.display = 'inline-block';
  updateHyperspaceChecklistUI();
}

// Abort Hyperspace Jump (during cancellable stages 1–3)
export function abortHyperdrive() {
  if (state.hsStage >= 1 && state.hsStage <= 3) {
    audio.playHyperSweep(false);
    state.hsStage = 0;
    state.hsElapsed = 0;
    state.hyperIntensity = 0;
    hyperTunnel.visible = false;
    document.getElementById('hyperspace-banner').style.display = 'none';
    document.getElementById('hyperspace-flash').style.opacity = '0';
    updateHyperspaceChecklistUI();
  }
}

// Lock a hyperspace destination (used by the galaxy map and by missions)
export function setTarget(sysId) {
  if (!STAR_SYSTEMS.some(s => s.id === sysId) || sysId === state.currentSystemId) return false;
  state.targetSystemId = sysId;
  updateTopBarUI();
  updateGalaxyDetailsUI(sysId);
  return true;
}
