// DOM UI wiring (initUI: buttons, keyboard, touch, hangar controls), camera cycling, flight-assist toggle.
import { THREE } from '../engine/three.js';
import { CONFIG_OPTIONS, MATERIAL_FINISHES, PAINT_PRESETS, SHIP_CLASSES } from './ships.js';
import { STAR_SYSTEMS } from './systems-data.js';
import * as rendererModule from '../engine/renderer.js';
import { audio, galCanvas, glCanvas, hangarGroup, hooks, renderer, state } from './core.js';
import { abortHyperdrive, clearInputs, engageHyperdrive, persistState, playerShip, pushUndo, rebuildShip, setMode } from './state.js';
import { applyHangarPreset, hangarBand, hangarView } from './camera.js';
import { initSystemsPower, renderSavedBuildsList, updateGalaxyDetailsUI, updateTopBarUI } from './panels.js';
import { closeSettings, cycleHudMode, initSettings, onSettingsChange, onSettingsClosed, openSettings, settingsOpen, updateSettings } from './settings.js';
import { initInput } from './input-setup.js';
import { initTouchControls } from './input-touch.js';
import { cancelControlsCapture } from './input-controls-ui.js';
import { closeDrawers, closeMenu, initMenus, toggleNavPanel } from './hud-menu.js';
import { NAME_MAX, sanitizeName } from './settings.js';
import { showToast } from './hud-toast.js';

// Populate UI Controls & Event Listeners
export function initUI() {
  initSettings({ state, renderer, rendererModule });
  initMenus({ setMode, openSettings });
  // Keyboard routing (bindings), gamepad polling, Settings > Controls and the flight manual's key list
  initInput({ state, hooks, updateSettings, onSettingsChange, toast: (t, lv) => { if (state.mode === 'flight') showToast(t, lv); } });
  onSettingsClosed(cancelControlsCapture);

  // Mode Navigation
  document.querySelectorAll('.mode-btn').forEach(btn => {
    btn.addEventListener('click', () => setMode(btn.dataset.mode));
  });

  // Top Bar Toggles
  const audioBtn = document.getElementById('btn-audio-toggle');
  audioBtn.addEventListener('click', () => {
    audio.enabled = !audio.enabled;
    if (audio.enabled) audio.init();
    audioBtn.textContent = 'Audio: ' + (audio.enabled ? 'on' : 'off');
    audioBtn.classList.toggle('active', audio.enabled);
  });

  // Reduced motion is a persisted setting; settings.js mirrors it into state.reducedMotion for the frame loop.
  const motionBtn = document.getElementById('btn-reduced-motion');
  const syncMotionBtn = () => {
    motionBtn.textContent = 'Motion: ' + (state.reducedMotion ? 'reduced' : 'full');
    motionBtn.classList.toggle('active', state.reducedMotion);
  };
  motionBtn.addEventListener('click', () => updateSettings({ reducedMotion: !state.settings.reducedMotion }));
  onSettingsChange(syncMotionBtn);
  syncMotionBtn();

  // Touch controls: on by default on touch-first devices, toggled from the menu everywhere (html.touch-ui drives CSS)
  const touchHudBtn = document.getElementById('btn-touch-hud');
  const setTouchUi = (on) => {
    document.documentElement.classList.toggle('touch-ui', on);
    touchHudBtn.classList.toggle('active', on);
    touchHudBtn.setAttribute('aria-pressed', String(on));
    touchHudBtn.textContent = 'Touch controls: ' + (on ? 'on' : 'off');
  };
  let coarse = false;
  try { coarse = window.matchMedia('(pointer: coarse)').matches; } catch (e) { /* old browsers */ }
  setTouchUi(coarse);
  touchHudBtn.addEventListener('click', () => setTouchUi(!document.documentElement.classList.contains('touch-ui')));

  const helpModal = document.getElementById('help-modal');
  document.getElementById('btn-help').addEventListener('click', () => { closeMenu(); clearInputs(state); helpModal.classList.add('open'); document.getElementById('btn-close-help').focus(); });
  document.getElementById('btn-close-help').addEventListener('click', () => helpModal.classList.remove('open'));

  // Hangar Ship Class Cards
  const classGrid = document.getElementById('ship-class-grid');
  Object.values(SHIP_CLASSES).forEach(sc => {
    const card = document.createElement('div');
    card.className = 'ship-card';
    card.dataset.shipClass = sc.id;
    card.innerHTML = `<div class="ship-card-name">${sc.name}</div><div class="ship-card-role">${sc.role}</div>`;
    card.addEventListener('click', () => {
      pushUndo();
      state.shipConfig.shipClass = sc.id;
      Object.assign(state.shipConfig, sc.defaults);
      audio.playBeep(740, 0.06);
      rebuildShip();
    });
    classGrid.appendChild(card);
  });

  // Hangar Subtabs
  document.querySelectorAll('.sub-tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.sub-tab-btn').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.config-section').forEach(s => s.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById('subtab-' + btn.dataset.subtab).classList.add('active');
    });
  });

  // Build Modular Option Grids
  const bindOptionGrid = (containerId, configKey, options, labelId) => {
    const container = document.getElementById(containerId);
    if (!container) return;
    container.innerHTML = '';
    options.forEach(opt => {
      const b = document.createElement('button');
      b.className = 'opt-btn';
      b.dataset.val = opt.id;
      b.textContent = opt.name;
      b.addEventListener('click', () => {
        pushUndo();
        state.shipConfig[configKey] = opt.id;
        if (configKey === 'emissionColor') {
          state.shipConfig.engineColor = opt.id;
          document.getElementById('col-engine').value = opt.id;
        }
        if (labelId) document.getElementById(labelId).textContent = opt.name.toUpperCase();
        audio.playBeep(920, 0.05);
        rebuildShip();
      });
      container.appendChild(b);
    });
  };

  bindOptionGrid('opt-wing-style', 'wingStyle', CONFIG_OPTIONS.wingStyle, 'lbl-wing');
  bindOptionGrid('opt-wingtip-style', 'wingtipStyle', CONFIG_OPTIONS.wingtipStyle, 'lbl-wingtip');
  bindOptionGrid('opt-hull-detail', 'hullDetail', CONFIG_OPTIONS.hullDetail, 'lbl-hull-detail');
  bindOptionGrid('opt-fin-style', 'finStyle', CONFIG_OPTIONS.finStyle, 'lbl-fins');
  bindOptionGrid('opt-equip-style', 'equipStyle', CONFIG_OPTIONS.equipStyle, 'lbl-equip');
  bindOptionGrid('opt-engine-type', 'engineType', CONFIG_OPTIONS.engineType);
  bindOptionGrid('opt-exhaust-type', 'exhaustType', CONFIG_OPTIONS.exhaustType);
  bindOptionGrid('opt-emission-color', 'emissionColor', CONFIG_OPTIONS.emissionColor);
  bindOptionGrid('opt-decal-style', 'decalPattern', CONFIG_OPTIONS.decalPattern);

  const finishOpts = Object.entries(MATERIAL_FINISHES).map(([id, f]) => ({ id, name: f.name }));
  bindOptionGrid('opt-material-finish', 'materialFinish', finishOpts);

  // Paint Presets
  const presetGrid = document.getElementById('paint-preset-grid');
  PAINT_PRESETS.forEach(pr => {
    const btn = document.createElement('button');
    btn.className = 'paint-preset-btn';
    btn.innerHTML = `
        <div class="swatch-dots">
          <span class="swatch-dot" style="background:${pr.primary}"></span>
          <span class="swatch-dot" style="background:${pr.accent}"></span>
        </div>
        <span>${pr.name}</span>
      `;
    btn.addEventListener('click', () => {
      pushUndo();
      state.shipConfig.primaryColor = pr.primary;
      state.shipConfig.secondaryColor = pr.secondary;
      state.shipConfig.accentColor = pr.accent;
      state.shipConfig.engineColor = pr.engine;
      state.shipConfig.canopyColor = pr.canopy;
      state.shipConfig.materialFinish = pr.finish;
      audio.playBeep(840, 0.06);
      rebuildShip();
    });
    presetGrid.appendChild(btn);
  });

  // Custom Color Pickers
  // Dragging a picker fires dozens of input events a second: rebuild at most once per animation frame.
  let colourQueued = false;
  const bindColorInput = (id, key) => {
    const el = document.getElementById(id);
    el.addEventListener('input', () => {
      if (!/^#[0-9a-f]{6}$/i.test(el.value)) return;
      state.shipConfig[key] = el.value;
      if (colourQueued) return;
      colourQueued = true;
      requestAnimationFrame(() => { colourQueued = false; rebuildShip(); });
    });
  };
  bindColorInput('col-primary', 'primaryColor');
  bindColorInput('col-secondary', 'secondaryColor');
  bindColorInput('col-accent', 'accentColor');
  bindColorInput('col-engine', 'engineColor');
  bindColorInput('col-canopy', 'canopyColor');

  // Ship Name & Save / Clone / Randomize / Undo / Reset
  const nameInput = document.getElementById('ship-name-input');
  nameInput.addEventListener('input', () => {
    state.shipConfig.shipName = sanitizeName(nameInput.value.slice(0, NAME_MAX));
    updateTopBarUI();
    persistState();
  });

  document.getElementById('btn-save-build').addEventListener('click', () => {
    state.savedBuilds.unshift(JSON.parse(JSON.stringify(state.shipConfig)));
    if (state.savedBuilds.length > 10) state.savedBuilds.pop();
    persistState();
    renderSavedBuildsList();
    const badge = document.getElementById('saved-status-badge');
    badge.textContent = 'SAVED!';
    setTimeout(() => { badge.textContent = 'SYNCED'; }, 1500);
    audio.playBeep(1040, 0.08);
  });

  document.getElementById('btn-duplicate-ship').addEventListener('click', () => {
    const copy = JSON.parse(JSON.stringify(state.shipConfig));
    copy.shipName = (copy.shipName + ' II').slice(0, 24);
    state.shipConfig = copy;
    state.savedBuilds.unshift(JSON.parse(JSON.stringify(copy)));
    rebuildShip();
    renderSavedBuildsList();
  });

  document.getElementById('btn-restore-ship').addEventListener('click', () => {
    if (state.undoStack.length > 0) {
      state.shipConfig = state.undoStack.pop();
      rebuildShip();
    }
  });

  document.getElementById('btn-reset-ship').addEventListener('click', () => {
    pushUndo();
    const cls = SHIP_CLASSES[state.shipConfig.shipClass];
    Object.assign(state.shipConfig, cls.defaults);
    const pr = PAINT_PRESETS[0];
    state.shipConfig.primaryColor = pr.primary;
    state.shipConfig.secondaryColor = pr.secondary;
    state.shipConfig.accentColor = pr.accent;
    state.shipConfig.engineColor = pr.engine;
    state.shipConfig.canopyColor = pr.canopy;
    state.shipConfig.materialFinish = pr.finish;
    state.shipConfig.decalPattern = 1;
    rebuildShip();
  });

  document.getElementById('btn-randomize-ship').addEventListener('click', () => {
    pushUndo();
    const pick = arr => arr[Math.floor(Math.random() * arr.length)];
    const clsKey = pick(Object.keys(SHIP_CLASSES));
    const pr = pick(PAINT_PRESETS);
    state.shipConfig.shipClass = clsKey;
    state.shipConfig.wingStyle = pick(CONFIG_OPTIONS.wingStyle).id;
    state.shipConfig.wingtipStyle = pick(CONFIG_OPTIONS.wingtipStyle).id;
    state.shipConfig.hullDetail = pick(CONFIG_OPTIONS.hullDetail).id;
    state.shipConfig.finStyle = pick(CONFIG_OPTIONS.finStyle).id;
    state.shipConfig.equipStyle = pick(CONFIG_OPTIONS.equipStyle).id;
    state.shipConfig.engineType = pick(CONFIG_OPTIONS.engineType).id;
    state.shipConfig.exhaustType = pick(CONFIG_OPTIONS.exhaustType).id;
    state.shipConfig.primaryColor = pr.primary;
    state.shipConfig.secondaryColor = pr.secondary;
    state.shipConfig.accentColor = pr.accent;
    state.shipConfig.engineColor = pr.engine;
    state.shipConfig.canopyColor = pr.canopy;
    state.shipConfig.materialFinish = pr.finish;
    state.shipConfig.decalPattern = pick(CONFIG_OPTIONS.decalPattern).id;
    audio.playBeep(780, 0.08);
    rebuildShip();
  });

  // Hangar Camera Preset Bar & Toggles
  document.querySelectorAll('[data-cam-preset]').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-cam-preset]').forEach(b => { b.classList.remove('active'); b.setAttribute('aria-pressed', 'false'); });
      btn.classList.add('active'); btn.setAttribute('aria-pressed', 'true');
      btn.blur(); // a stale focus ring read as a second selected preset
      const p = btn.dataset.camPreset;
      state.hangarCamPreset = p;
      state.hangarAutoRotate = (p === 'orbit');
      document.getElementById('btn-auto-rotate').classList.toggle('active', state.hangarAutoRotate);
      // presets come from the shown ship's framing: FRONT looks at the nose (-Z), ENGINES at the tail
      applyHangarPreset(state, currentHangarView(), p);
    });
  });

  document.getElementById('btn-auto-rotate').addEventListener('click', (e) => {
    state.hangarAutoRotate = !state.hangarAutoRotate;
    e.currentTarget.classList.toggle('active', state.hangarAutoRotate);
  });

  document.getElementById('btn-hangar-lights').addEventListener('click', (e) => {
    state.hangarLightsOn = !state.hangarLightsOn;
    e.currentTarget.classList.toggle('active', state.hangarLightsOn);
    hangarGroup.userData.shafts.forEach(s => { s.visible = state.hangarLightsOn; });
  });

  document.getElementById('btn-engine-test').addEventListener('click', (e) => {
    state.hangarEngineTest = !state.hangarEngineTest;
    e.currentTarget.classList.toggle('active', state.hangarEngineTest);
    audio.init();
    audio.playBeep(state.hangarEngineTest ? 520 : 340, 0.12);
  });

  // Launch & Hyperjump Buttons
  document.getElementById('btn-launch-flight').addEventListener('click', () => {
    audio.init();
    closeDrawers();
    setMode('flight');
  });
  document.getElementById('btn-launch-hyperspace').addEventListener('click', () => {
    audio.init();
    engageHyperdrive();
  });
  document.getElementById('btn-engage-hyperdrive').addEventListener('click', () => {
    audio.init();
    engageHyperdrive();
  });
  document.getElementById('btn-hs-panel-engage').addEventListener('click', () => {
    audio.init();
    engageHyperdrive();
  });
  document.getElementById('hs-abort-btn').addEventListener('click', () => abortHyperdrive());
  document.getElementById('btn-return-hangar').addEventListener('click', () => { closeMenu(); setMode('hangar'); });

  // Flight Mode Controls
  document.getElementById('btn-cycle-camera').addEventListener('click', () => cycleCamera());
  document.getElementById('btn-toggle-assist').addEventListener('click', () => toggleFlightAssist());
  document.getElementById('btn-mouse-steer').addEventListener('click', (e) => {
    state.mouseSteer = !state.mouseSteer;
    e.currentTarget.textContent = 'Mouse aim: ' + (state.mouseSteer ? 'on' : 'off');
    e.currentTarget.classList.toggle('active', state.mouseSteer);
  });

  // Hyperspace Destination Select Dropdown
  const hsSelect = document.getElementById('hs-dest-select');
  STAR_SYSTEMS.forEach(sys => {
    const opt = document.createElement('option');
    opt.value = sys.id;
    opt.textContent = `${sys.code} // ${sys.name} (${sys.starClass})`;
    hsSelect.appendChild(opt);
  });
  hsSelect.value = state.targetSystemId;
  hsSelect.addEventListener('change', () => {
    state.targetSystemId = hsSelect.value;
    updateTopBarUI();
    updateGalaxyDetailsUI(state.targetSystemId);
  });

  // Galaxy Map Buttons
  document.getElementById('btn-gal-jump').addEventListener('click', () => {
    audio.init();
    engageHyperdrive();
  });
  document.getElementById('btn-gal-instant').addEventListener('click', () => {
    setMode('flight');
  });

  // Galaxy Canvas Click Selection
  galCanvas.addEventListener('click', (e) => {
    const rect = galCanvas.getBoundingClientRect();
    const mx = (e.clientX - rect.left) / rect.width;
    const my = (e.clientY - rect.top) / rect.height;
    let closest = null, bestDist = 0.08;
    STAR_SYSTEMS.forEach(sys => {
      const d = Math.hypot(sys.mapPos.x - mx, sys.mapPos.y - my);
      if (d < bestDist) { bestDist = d; closest = sys; }
    });
    if (closest) {
      state.targetSystemId = closest.id;
      hsSelect.value = closest.id;
      audio.playBeep(880, 0.06);
      updateTopBarUI();
      updateGalaxyDetailsUI(closest.id);
    }
  });

  // Ship Systems: one power control path, the career power distribution (panels.js)
  initSystemsPower();

  // Orbit Drag & Zoom on 3D Canvas
  glCanvas.addEventListener('pointerdown', (e) => {
    state.isDraggingOrbit = true;
    state.dragStart.x = e.clientX;
    state.dragStart.y = e.clientY;
  });
  window.addEventListener('pointermove', (e) => {
    state.mouseNorm.x = (e.clientX / window.innerWidth) * 2 - 1;
    state.mouseNorm.y = (e.clientY / window.innerHeight) * 2 - 1;
    if (!state.isDraggingOrbit) return;
    const dx = e.clientX - state.dragStart.x;
    const dy = e.clientY - state.dragStart.y;
    state.dragStart.x = e.clientX;
    state.dragStart.y = e.clientY;
    state.orbitYaw -= dx * 0.007;
    state.orbitPitch = THREE.MathUtils.clamp(state.orbitPitch + dy * 0.006, -0.35, 1.42);
    state.hangarAutoRotate = false;
    document.getElementById('btn-auto-rotate').classList.remove('active');
  });
  window.addEventListener('pointerup', () => { state.isDraggingOrbit = false; });
  glCanvas.addEventListener('wheel', (e) => {
    const k = Math.exp(THREE.MathUtils.clamp(e.deltaY, -200, 200) * 0.0012); // proportional, so a Wraith and a Titan zoom alike
    if (state.mode === 'hangar' || state.mode === 'systems') state.orbitDist = THREE.MathUtils.clamp(state.orbitDist * k, state.hangarZoom.min, state.hangarZoom.max);
    else state.flightOrbitDist = THREE.MathUtils.clamp(state.flightOrbitDist * k, 5.2, 22.0);
  }, { passive: true });

  // Touch flight controls (stick, throttle slider, hold buttons): input-touch.js
  initTouchControls({ state, hooks, onHyper: () => engageHyperdrive(), onCamera: () => cycleCamera() });
  // Focus loss: keys pressed before alt-tab never see their keyup.
  window.addEventListener('blur', () => clearInputs(state));
  document.addEventListener('visibilitychange', () => { if (document.hidden) clearInputs(state); });

  // Keyboard Controls
  // Text fields, selects and sliders keep their own keys (typing a ship name must not fly the ship).
  const typing = () => {
    const a = document.activeElement, tag = a && a.tagName;
    return a === nameInput || tag === 'SELECT' || tag === 'TEXTAREA' || (tag === 'INPUT' && a.type !== 'button' && a.type !== 'checkbox');
  };
  const helpOpen = () => helpModal.classList.contains('open');
  window.addEventListener('keydown', (e) => {
    // Escape only ever closes things (topmost first) or aborts a jump; it never opens the manual
    if (e.code === 'Escape') {
      if (closeSettings() || closeMenu(true) || closeDrawers()) return;
      if (helpOpen()) { helpModal.classList.remove('open'); return; }
      if (state.hsStage >= 1 && state.hsStage <= 3) abortHyperdrive();
      return;
    }
    if (typing() || settingsOpen()) return;
    if (e.key === '?' || e.code === 'F1') { e.preventDefault(); helpModal.classList.toggle('open'); if (helpOpen()) clearInputs(state); return; }
    if (helpOpen()) return; // flight input stays off while the manual is up
    state.keys[e.code] = true;
    if ((e.code === 'Space' || e.code === 'Backspace') && e.target === document.body) e.preventDefault();
    if (e.code === 'KeyH') engageHyperdrive();
    else if (e.code === 'KeyV' && !e.repeat) cycleHudMode();
    else if (e.code === 'KeyN' && !e.repeat) toggleNavPanel();
    else if (e.code === 'KeyC') cycleCamera();
    else if (e.code === 'KeyL' && !e.repeat) toggleFlightAssist();
  });
  window.addEventListener('keyup', (e) => { state.keys[e.code] = false; });
}

export function cycleCamera() {
  state.cameraModeIndex = (state.cameraModeIndex + 1) % state.cameraModes.length;
  const modeName = state.cameraModes[state.cameraModeIndex];
  document.getElementById('btn-cycle-camera').textContent = `CAMERA: ${modeName} [C]`;
  audio.playBeep(760, 0.05);
}

export function toggleFlightAssist() {
  state.flightAssist = !state.flightAssist;
  document.getElementById('hud-assist-badge').textContent = 'ASSIST: ' + (state.flightAssist ? 'ON' : 'OFF');
  document.getElementById('btn-toggle-assist').classList.toggle('active', state.flightAssist);
  audio.playBeep(620, 0.05);
  if (state.mode === 'flight') showToast(state.flightAssist ? 'Flight assist on' : 'Flight assist off: momentum is kept. Hold B for a full stop.', state.flightAssist ? 'safe' : 'caution');
}

/** The hangar framing for the shown ship at the live viewport (null before the first ship is built). */
export function currentHangarView() {
  const w = window.innerWidth, h = window.innerHeight;
  return hangarView(playerShip, w, h, hangarBand(w, h));
}
