// The frame loop: animate(now) runs simulation, camera, FX, render and 2D overlays.
// Flight motion comes from the fixed-step ship-sim (flight.js); this file sequences the frame.
//
// Error isolation: the simulation section runs in try/finally so the render and the HUD always run;
// each mission hook is wrapped on its own and logged once. A loop that throws for 30 frames in a row shows the
// diagnostics overlay. Hot paths reuse module-scope scratch objects.
import { THREE } from '../engine/three.js';
import { STAR_SYSTEMS } from './systems-data.js';
import { HYPERSPACE_STAGES, hyperFlashOpacity, updateStreakSystem } from './hyperspace.js';
import { audio, camera, hooks, hyperTunnel, originShift, renderer, scene, sky, spaceGroup, state, streakSystem } from './core.js';
import { currentSystem3D, loadStarSystem, playerShip } from './state.js';
import { updateHyperspaceChecklistUI } from './panels.js';
import { renderGalaxyMap } from './galaxy-map.js';
import { renderFlightHUD } from './hud.js';
import { atmo, atmoEl, entryEl, eulerFromQuat, rebase, thalEnvInto, updateAtmosphere } from './environment.js';
import { camOut, collideSim, hitEl, hullFlash, pushOut, setShipRadius, syncHull, updateWarning, warnEl } from './collision.js';
import { ap, apCamera, apMarker, apStep, navUpdate, nearestPad } from './nav.js';
import { FL, ensureSim, pilotInput, publishFlight, rememberWritten, renderToSim, setPadTarget, stepFlight, syncFromGame, writeToGame } from './flight.js';
import { applyHangarPreset, cameraImpulse, createCameraRig, hangarBand, hangarCameraPose, hangarView, normalizeMode, shipRadius, updateCamera, setCockpitView } from './camera.js';
import { HANGAR_FOV } from './hangar.js';
import { updateLighting } from './lighting.js';
import { showScriptError } from './api.js';
import { CRUISE, cancelCruise, qForward, teleport, v3 } from '../sim/index.js';
import { liveStructures } from './world.js';
import { sweepStructures } from './world-collide.js';

// Main Real-Time Simulation & Render Loop
export let lastTime = performance.now();
export let curSpU = 0; // speed in render units/s, written by animate()
export const camRig = createCameraRig();
const REBASE_AT = 50;  // render units (5 km): keep the ship near the float32 origin
const HS_CRUISE = 6000; // m/s: kinematic speed on the ship's nose through the jump's acceleration stages
const HS_CLEAR = 3000;  // m: minimum height kept over any world during the jump
const FATAL_STREAK = 30; // frames in a row that threw before the overlay explains it
const HOOK_DROP = 120;   // a mission hook that has failed this many times is removed
const _fw = v3(), _tmp = new THREE.Vector3(), _sim = v3(), _apRel = new THREE.Vector3(), _apLook = new THREE.Vector3();
const _tunnelQ = new THREE.Quaternion(), _tunnelRot = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
let _boostWas = false, _frames = 0, _streak = 0, _lastErr = null;
const _logged = new Set();

/** Frames that reached the end of the loop (main.js uses it to tell a boot failure from a later error). */
export const framesDrawn = () => _frames;

/** The renderer's per-frame environment, filled in place every frame (lighting.js may adjust it in updateLighting). */
const _env = {
  time: 0, shipPos: new THREE.Vector3(), streakFactor: 0, atmoK: 0, atmoDens: 0, atmoCol: atmo.col, starFade: 1,
  bases: undefined, tc: undefined, tp: undefined, trot: undefined, hyperIntensity: 0,
  sunDir: new THREE.Vector3(0, 0, 1), // only the renderer's fallback key light reads it; lighting.js owns the real sun
};
const _lightCtx = { mode: 'hangar', dt: 0, state, renderer, scene, camera, env: _env };
const _camCtx = {
  mode: 'CHASE', ship: null, shipPos: null, shipQuat: null, R: 1, speedFrac: 0, boosting: false, cruising: false,
  hsStage: 0, hyperIntensity: 0, reducedMotion: false, orbitYaw: 0, orbitPitch: 0, orbitDist: 0, keys: null,
};
const _fx = { streakLen: 0, streakSpeed: 0, streakAlpha: 0, spun: false };
const _hangarPos = new THREE.Vector3(), _hangarLook = new THREE.Vector3(), _hangarLookCur = new THREE.Vector3(0, -1, 0);
let _hangarView = null;

function logOnce(key, e) {
  _lastErr = e;
  if (_logged.has(key)) return;
  _logged.add(key);
  console.error(`[loop] ${key} threw (logged once)`, e);
}

/** Run hook callbacks one by one: a throwing hook is logged once, skipped, and removed after HOOK_DROP failures. */
export function runHooks(list, name, a, b, c, d) {
  for (let i = 0; i < list.length; i++) {
    const f = list[i];
    try { f(a, b, c, d); } catch (e) {
      f.__fails = (f.__fails || 0) + 1;
      logOnce(`hooks.${name}[${f.name || i}]`, e);
      if (f.__fails >= HOOK_DROP) { list.splice(i, 1); i--; console.warn(`[loop] removed hooks.${name} callback after ${HOOK_DROP} failures`); }
    }
  }
}

/** The mission layer's story crawl holds the world still until it closes. */
let _crawlEl;
function crawlOpen() {
  if (_crawlEl === undefined || (_crawlEl && !_crawlEl.isConnected)) _crawlEl = document.getElementById('ms-crawl');
  return !!(_crawlEl && _crawlEl.style.display === 'block');
}

/** Hyperspace stage 7: the new system is loaded and the ship sits at its arrival point. */
function hyperArrive() {
  const sim = FL.sim; if (!sim) return;
  renderToSim(_sim, state.shipPos, originShift);
  qForward(_fw, sim.body.q);
  teleport(sim, _sim, { x: _fw.x * 300, y: _fw.y * 300, z: _fw.z * 300 }, null);
  rememberWritten(state);
}
/** End of the jump: the sim owns the ship again, at a modest speed on the nose. */
function hyperRelease() {
  const sim = FL.sim; if (!sim) return;
  sim.external = false;
  qForward(_fw, sim.body.q);
  const v = Math.min(sim.params.localMaxSpeed * 0.5, Math.hypot(sim.body.vel.x, sim.body.vel.y, sim.body.vel.z));
  sim.body.vel.x = _fw.x * v; sim.body.vel.y = _fw.y * v; sim.body.vel.z = _fw.z * v;
}
/** While the sequence owns the ship (stages 2-7) it moves kinematically on its nose; the sim does not step. */
let _hsV0 = 0;
function hyperMotion(sdt) {
  const sim = FL.sim, st = state.hsStage, t = state.hsElapsed;
  if (st === 1 && sim.cruise.state !== CRUISE.IDLE) cancelCruise(sim);
  const owned = st >= 2 && st <= 7;
  if (!owned) { if (sim.external && st === 0) hyperRelease(); return; }
  sim.external = true;
  const b = sim.body, cur = Math.hypot(b.vel.x, b.vel.y, b.vel.z);
  let v;
  if (st === 2) { v = Math.max(cur, 50); _hsV0 = v; }
  else if (st === 3) { const p = Math.min(1, Math.max(0, (t - 4.5) / 2.5)); v = THREE.MathUtils.lerp(_hsV0, HS_CRUISE, p * p); }
  else if (st <= 6) v = HS_CRUISE;
  else v = THREE.MathUtils.lerp(HS_CRUISE, 300, Math.min(1, (t - 16.0) / 1.5));
  qForward(_fw, b.q);
  b.vel.x = _fw.x * v; b.vel.y = _fw.y * v; b.vel.z = _fw.z * v;
  _sim.x = b.pos.x + b.vel.x * sdt; _sim.y = b.pos.y + b.vel.y * sdt; _sim.z = b.pos.z + b.vel.z * sdt;
  for (const o of sim.bodies) { // the jump skims over a world in its path instead of passing through it
    const dx = _sim.x - o.pos.x, dy = _sim.y - o.pos.y, dz = _sim.z - o.pos.z, d = Math.hypot(dx, dy, dz), need = o.radius + HS_CLEAR;
    if (d < need && d > 0) { const k = need / d; _sim.x = o.pos.x + dx * k; _sim.y = o.pos.y + dy * k; _sim.z = o.pos.z + dz * k; }
  }
  teleport(sim, _sim, null, null);
  b.w.x = b.w.y = b.w.z = 0;
}

/** Planet/star spin. Planets turn at the sim's rate, so pads drawn on the surface move with the sim's ground. */
function spinCelestials(celestials, sysId, sdt) {
  const sb = FL.sim && FL.sysId === sysId ? FL.sim.bodies : null;
  for (let i = 0; i < celestials.length; i++) {
    const c = celestials[i];
    if (sb && sb[i] && sb[i].kind === 'PLANET') c.userData.spin = sb[i].spin;
    const spin = c.userData.spin || 0;
    if (c.userData.sphere) c.userData.sphere.rotation.y += sdt * spin;
    else c.rotation.y += sdt * spin;
  }
}

const sysById = (id, fb) => STAR_SYSTEMS.find(s => s.id === id) || STAR_SYSTEMS[fb];

export function animate(now) {
  if (state.autoLoop !== false) requestAnimationFrame(animate);
  if (!Number.isFinite(now)) now = performance.now(); // a bare animate() (manual stepping) must not poison dt with NaN
  const dt = Math.max(0, Math.min(0.05, (now - lastTime) / 1000)); // a stale real-time frame after manual stepping must not run time backwards
  lastTime = now;
  const elapsedSeconds = now / 1000;
  const flyingMode = !(state.mode === 'hangar' || state.mode === 'systems');
  const camMode = normalizeMode(state.cameraModes[state.cameraModeIndex]);
  const photo = flyingMode && camMode === 'PHOTO';
  const held = flyingMode && crawlOpen();
  const sdt = photo || held ? 0 : dt; // PHOTO and the story crawl pause the world; the free camera still moves in real time
  const curSys = sysById(state.currentSystemId, 0);
  let threw = false;
  _fx.streakLen = 0; _fx.streakSpeed = 0; _fx.streakAlpha = 0; _fx.spun = false;

  try {
    stepHyperspace(sdt);
    if (flyingMode) stepFlying(dt, sdt, curSys, camMode, photo, held); else stepHangar(dt);
    stepWorld(dt, sdt, curSys);
  } catch (e) {
    threw = true; logOnce('simulation', e);
  } finally {
    // Audio runs every frame, inactive flight included, so the flight layers fade out in the hangar.
    try {
      if (audio.updateEngine) audio.updateEngine(Math.max(0, state.throttle), state.isBoosting, state.hyperIntensity, state.mode);
      if (audio.updateFlight) audio.updateFlight(state.flight, sdt);
    } catch (e) { logOnce('audio', e); }
    runHooks(hooks.update, 'update', sdt, elapsedSeconds);
    try { renderScene(dt, sdt, elapsedSeconds, curSys); } catch (e) { threw = true; logOnce('render', e); }
    try { renderFlightHUD(elapsedSeconds); renderGalaxyMap(elapsedSeconds); } catch (e) { threw = true; logOnce('overlays', e); }
  }
  _frames++;
  _streak = threw ? _streak + 1 : 0;
  if (_streak === FATAL_STREAK) showScriptError(_lastErr, 'the frame loop');
}

// 1. 8-stage hyperspace sequence state machine
function stepHyperspace(sdt) {
  if (state.hsStage <= 0) return;
  const flashEl = el('hyperspace-flash');
  state.hsElapsed += sdt;
  const t = state.hsElapsed;
  let activeStageObj = HYPERSPACE_STAGES[0];
  for (const st of HYPERSPACE_STAGES) if (t >= st.tStart && t < st.tEnd) { activeStageObj = st; break; }
  if (t >= 18.6) { // Jump complete -> Return to Exploration
    hyperRelease();
    state.hsStage = 0; state.hsElapsed = 0; state.hyperIntensity = 0;
    hyperTunnel.visible = false;
    flashEl.style.opacity = '0';
    el('hyperspace-banner').style.display = 'none';
    updateHyperspaceChecklistUI();
    return;
  }
  const prevStage = state.hsStage;
  state.hsStage = activeStageObj.id;
  if (state.hsStage !== prevStage) {
    audio.playBeep(520 + state.hsStage * 95, 0.09);
    if (state.hsStage === 7 && prevStage < 7) { // swap the star system at the exit
      state.shipPos.set(0, 0, 80);
      loadStarSystem(state.hsDestId || state.targetSystemId);
      pushOut(30); // validate the arrival point against all solids before control returns
      hyperArrive();
    }
    updateHyperspaceChecklistUI();
  }
  // the destination is fixed at engage time: loadStarSystem moves targetSystemId on at stage 7
  const dest = sysById(state.hsDestId || state.targetSystemId, 1);
  setText('hs-stage-name', activeStageObj.title);
  setText('hs-stage-desc', `${activeStageObj.desc} // DEST: ${dest.name}`);
  setStyle('hs-progress-bar', 'width', `${Math.min(100, (t / 17.5) * 100).toFixed(1)}%`);
  setText('hs-timer-readout', `FTL T-${Math.max(0, 17.5 - t).toFixed(1)}s`);
  setStyle('hs-abort-btn', 'display', activeStageObj.cancellable ? 'inline-block' : 'none');

  const L = THREE.MathUtils.lerp, fx = _fx, rm = state.reducedMotion;
  switch (state.hsStage) {
    case 1: state.hyperIntensity = L(0.0, 0.25, t / 2.2); hyperTunnel.visible = false; break;
    case 2: { const p = (t - 2.2) / 2.3; state.hyperIntensity = L(0.25, 0.65, p); fx.streakLen = 4.0 * p; fx.streakSpeed = 65; fx.streakAlpha = p * 0.45; break; }
    case 3: { const p = (t - 4.5) / 2.5; state.hyperIntensity = L(0.65, 1.0, p); fx.streakLen = L(4.0, 42.0, p * p); fx.streakSpeed = L(80, 420, p); fx.streakAlpha = L(0.45, 0.95, p); break; }
    case 4: {
      const p = (t - 7.0) / 1.6;
      state.hyperIntensity = 1.25; fx.streakLen = 58.0; fx.streakSpeed = 560; fx.streakAlpha = 1.0;
      hyperTunnel.visible = true; hyperTunnel.material.opacity = p * 0.88;
      flashEl.style.opacity = String(hyperFlashOpacity(4, p, rm));
      break;
    }
    case 5: state.hyperIntensity = 1.35; fx.streakLen = 72.0; fx.streakSpeed = 680; fx.streakAlpha = 1.0; hyperTunnel.visible = true; hyperTunnel.material.opacity = 0.88; flashEl.style.opacity = '0'; break;
    case 6: {
      const p = (t - 13.8) / 2.2;
      state.hyperIntensity = L(1.35, 0.85, p); fx.streakLen = L(72.0, 26.0, p); fx.streakSpeed = L(680, 240, p); fx.streakAlpha = 0.9;
      hyperTunnel.visible = true; hyperTunnel.material.opacity = (1.0 - p * 0.6) * 0.88;
      break;
    }
    case 7: {
      const p = (t - 16.0) / 1.5;
      state.hyperIntensity = L(0.85, 0.15, p); fx.streakLen = L(26.0, 2.0, p); fx.streakSpeed = 120; fx.streakAlpha = 1.0 - p;
      hyperTunnel.visible = false;
      flashEl.style.opacity = String(hyperFlashOpacity(7, p, rm));
      break;
    }
    case 8: state.hyperIntensity = 0.0; hyperTunnel.visible = false; flashEl.style.opacity = '0'; break;
  }
}

// 2a. Hangar / systems: orbit camera around the display ship (the builder owns the presentation scale and stand height)
function stepHangar(dt) {
  warnEl.style.display = 'none'; hitEl.style.opacity = '0'; atmoEl.style.display = 'none'; entryEl.style.opacity = '0';
  state.flight.active = false;
  setCockpitView(playerShip, false);
  if (state.hangarAutoRotate) state.orbitYaw += dt * 0.32;
  playerShip.position.set(0, 0, 0); // the builder puts the hangar ship on its gear at display scale
  playerShip.quaternion.set(0, 0, 0, 1);
  playerShip.useQuaternion = true;
  if (camera.fov !== HANGAR_FOV) { camera.fov = HANGAR_FOV; camera.updateProjectionMatrix(); }
  camera.up.set(0, 1, 0);
  const w = window.innerWidth, h = window.innerHeight;
  const view = hangarView(playerShip, w, h, hangarBand(w, h));
  if (view) {
    // a new ship, class or viewport re-frames the selected preset (auto-spin keeps its current heading)
    if (view !== _hangarView) { _hangarView = view; applyHangarPreset(state, view, state.hangarCamPreset, state.hangarAutoRotate); }
    state.hangarZoom.min = view.min; state.hangarZoom.max = view.max;
    state.orbitDist = hangarCameraPose(view, state.orbitYaw, state.orbitPitch, state.orbitDist, _hangarPos, _hangarLook);
    camera.position.lerp(_hangarPos, 0.14);
    _hangarLookCur.lerp(_hangarLook, 0.14);
    camera.lookAt(_hangarLookCur);
  } else {
    const cx = Math.sin(state.orbitYaw) * Math.cos(state.orbitPitch) * state.orbitDist;
    const cy = Math.sin(state.orbitPitch) * state.orbitDist + 0.3;
    const cz = Math.cos(state.orbitYaw) * Math.cos(state.orbitPitch) * state.orbitDist;
    camera.position.lerp(_tmp.set(cx, cy, cz), 0.14);
    camera.lookAt(0, 0.15, 0);
  }
  camRig.mode = '';
}

// 2b. Flight: ship-sim, autopilot, collisions, camera
function stepFlying(dt, sdt, curSys, camMode, photo, held) {
  const R = shipRadius(playerShip);
  setShipRadius(R);
  const sim = ensureSim(state, curSys, originShift);
  syncFromGame(state, originShift);
  const canSteer = (state.hsStage === 0 || state.hsStage >= 8) && !photo && !held;
  hyperMotion(sdt);
  const apOn = state.hsStage === 0 && apStep(sdt);
  if (!apOn) pilotInput(state, sdt, canSteer);
  setPadTarget(nearestPad());
  FL.clearance = ap.on && FL.pad ? 'CLEARED' : 'NONE';
  const frame = stepFlight(sdt);
  collideSim(frame, sdt);
  // advance the drawn surfaces to the same instant as the sim, then refresh the pad for the landing telemetry
  if (currentSystem3D) { spinCelestials(currentSystem3D.userData.celestials, curSys.id, sdt); _fx.spun = true; }
  if (FL.pad) FL.pad = nearestPad();
  writeToGame(state, originShift, frame);
  const P = state.shipPos;
  if (Math.max(Math.abs(P.x), Math.abs(P.y), Math.abs(P.z)) > REBASE_AT) {
    const sh = rebase();
    camRig.photo.pos.x -= sh[0]; camRig.photo.pos.y -= sh[1]; camRig.photo.pos.z -= sh[2];
    rememberWritten(state);
  }
  eulerFromQuat(state.shipQuat, state.shipEuler);
  const T = frame.telemetry, V = state.shipVel, spU = V.length();
  state.angVel.set(frame.angVel.x, frame.angVel.y, frame.angVel.z);
  state.isBoosting = !!frame.thrusters.boost;
  state.boostEnergy = Math.max(0, Math.min(100, 100 - T.heat)); // boost headroom = heat margin
  state.gravity = T.gravity; // m/s²
  curSpU = spU;
  syncHull();
  const forward = _fw; qForward(forward, frame.q);
  updateWarning(dt, spU > 1e-4 ? _tmp.set(V.x / spU, V.y / spU, V.z / spU) : _tmp.set(forward.x, forward.y, forward.z), spU);
  playerShip.position.copy(P);
  playerShip.quaternion.copy(state.shipQuat);
  playerShip.useQuaternion = true;
  const vis = playerShip.userData.ship;
  if (vis) {
    if (vis.runtime) vis.runtime.reducedMotion = !!state.reducedMotion; // strobes respect reduced motion
    if (vis.setThrusters) vis.setThrusters(frame.thrusters, sdt);
    if (vis.gear && vis.gear.setDeploy) vis.gear.setDeploy(state.flight.gear.t);
  }

  // sky parallax for the starfield shader (capped so cruise does not smear it)
  const pk = sdt / Math.max(1, spU / 20);
  sky.x += V.x * pk; sky.y += V.y * pk; sky.z += V.z * pk;

  if (hyperTunnel.visible) { // the tunnel rides ahead of the ship along its nose
    hyperTunnel.position.copy(P).addScaledVector(forward, 110);
    hyperTunnel.quaternion.copy(_tunnelQ.copy(state.shipQuat).multiply(_tunnelRot));
    hyperTunnel.useQuaternion = true;
  }

  if (state.isBoosting && !_boostWas) cameraImpulse(camRig, 0.15, 0.25);
  _boostWas = state.isBoosting;
  if (hullFlash > 0.3) cameraImpulse(camRig, hullFlash * 0.6, 0.2);
  if (state.hsStage === 4 && state.hsElapsed < 7.1) cameraImpulse(camRig, 0.2, 0.3);

  // Camera: the autopilot's cinematic landing shots replace CHASE; every other mode is the pilot's choice
  const apc = camMode === 'CHASE' ? apCamera(dt) : null;
  let fov;
  if (apc) {
    // smoothed relative to the ship, so a ship riding the spinning surface (hundreds of m/s) stays framed
    const kk = 1 - Math.exp(-dt * 2.6), cp = camera.position, lk = camera.target, ar = _apRel, al = _apLook;
    if (camRig.mode !== 'AP') { ar.copy(cp).sub(P); al.copy(lk).sub(P); }
    ar.x += (apc.pos[0] - P.x - ar.x) * kk; ar.y += (apc.pos[1] - P.y - ar.y) * kk; ar.z += (apc.pos[2] - P.z - ar.z) * kk;
    al.x += (apc.look[0] - P.x - al.x) * kk; al.y += (apc.look[1] - P.y - al.y) * kk; al.z += (apc.look[2] - P.z - al.z) * kk;
    cp.copy(P).add(ar); lk.copy(P).add(al);
    camera.fov += (60 - camera.fov) * kk; camera.updateProjectionMatrix();
    camera.up.set(apc.up[0], apc.up[1], apc.up[2]); camOut(); camera.lookAt(lk); apMarker(apc);
    camRig.mode = 'AP'; fov = camera.fov;
    setCockpitView(playerShip, false);
  } else {
    if (camMode !== 'CHASE') apCamera(dt); // keeps the marker state machine consistent
    const c = _camCtx;
    c.mode = camMode; c.ship = playerShip; c.shipPos = P; c.shipQuat = state.shipQuat; c.R = R;
    c.speedFrac = T.speed / sim.params.localMaxSpeed; c.boosting = state.isBoosting;
    c.cruising = T.cruiseState === CRUISE.CRUISING || T.cruiseState === CRUISE.DECELERATING;
    c.hsStage = state.hsStage; c.hyperIntensity = state.hyperIntensity; c.reducedMotion = state.reducedMotion;
    c.orbitYaw = state.orbitYaw; c.orbitPitch = state.orbitPitch; c.orbitDist = state.flightOrbitDist; c.keys = state.keys;
    fov = updateCamera(camera, camRig, c, dt);
    if (camRig.mode !== 'COCKPIT') { if (camRig.mode !== 'PHOTO') camInsideStructures(P); camOut(); camera.lookAt(camera.target); }
    setCockpitView(playerShip, camRig.cockpit);
  }
  publishFlight(state.flight, frame, sdt, camMode, fov);
}

/**
 * Keep a ship-relative camera on the ship's side of station walls: sweep a small sphere from the ship to the camera
 * through the station box colliders and stop it short of the first wall (a Titan's chase camera in the Kestrel bay).
 */
const CAM_WALL_M = 1.5;
const _camA = { x: 0, y: 0, z: 0 }, _camB = { x: 0, y: 0, z: 0 }, _camHit = { t: 0, name: '', normal: null, pos: null, depth: 0 };
function camInsideStructures(P) {
  const S = liveStructures(currentSystem3D, originShift);
  if (!S.length) return;
  const c = camera.position, M = 100;
  _camA.x = (P.x + originShift.x) * M; _camA.y = (P.y + originShift.y) * M; _camA.z = (P.z + originShift.z) * M;
  _camB.x = (c.x + originShift.x) * M; _camB.y = (c.y + originShift.y) * M; _camB.z = (c.z + originShift.z) * M;
  const h = sweepStructures(S, _camA, _camB, CAM_WALL_M, _camHit);
  if (!h) return;
  const t = Math.max(0, h.t - CAM_WALL_M / Math.max(1e-3, Math.hypot(_camB.x - _camA.x, _camB.y - _camA.y, _camB.z - _camA.z)));
  c.set(P.x + (c.x - P.x) * t, P.y + (c.y - P.y) * t, P.z + (c.z - P.z) * t);
}

// 4-5. Celestial bodies, asteroids, patrol traffic, line streaks
function stepWorld(dt, sdt, curSys) {
  if (currentSystem3D) currentSystem3D.visible = !(state.hsStage >= 4 && state.hsStage <= 6);
  if (currentSystem3D && spaceGroup.visible && currentSystem3D.visible) {
    const { celestials, asteroids, traffic } = currentSystem3D.userData;
    if (!_fx.spun) spinCelestials(celestials, curSys.id, sdt);
    for (const ast of asteroids) {
      const u = ast.userData;
      ast.rotation.x += u.rotVel[0] * sdt; ast.rotation.y += u.rotVel[1] * sdt;
      ast.position.x += u.driftVel[0] * sdt; ast.position.z += u.driftVel[2] * sdt;
    }
    for (const tr of traffic) {
      const u = tr.userData;
      u.orbitAngle += sdt * 0.08;
      const a = u.orbitAngle, r = u.orbitRadius;
      tr.position.set(Math.cos(a) * r - originShift.x, u.yBase - originShift.y, -220 + Math.sin(a) * r - originShift.z);
      tr.rotation.y = -a;
    }
  }
  // streaks are the hyperspace corridor only; boost in normal space no longer fakes a speed field
  updateStreakSystem(streakSystem, state.shipPos, state.shipQuat, sdt, _fx.streakLen, _fx.streakSpeed, _fx.streakAlpha);
  updateAtmosphere(sdt, curSys.sunDir);
  navUpdate(dt);
}

// 7. Render the 3D scene (lighting director first, then the renderer)
function renderScene(dt, sdt, elapsedSeconds, curSys) {
  const E = _env;
  E.time = elapsedSeconds;
  E.shipPos.set(sky.x, sky.y, sky.z);
  E.streakFactor = state.hyperIntensity;
  E.atmoK = atmo.phys ? 0 : atmo.k; E.atmoDens = atmo.phys ? 0 : atmo.dens; E.atmoCol = atmo.col;
  E.starFade = atmo.phys ? atmo.sf : atmo.fade;
  thalEnvInto(E);
  E.hyperIntensity = state.hyperIntensity;
  E.sunDir.set(curSys.sunDir[0], curSys.sunDir[1], curSys.sunDir[2]);
  const L = _lightCtx;
  L.mode = state.mode; L.dt = dt;
  try { updateLighting(L); } catch (e) { logOnce('lighting', e); }
  if (!state.noRender) renderer.render(scene, camera, E);
}

const _els = {};
function el(id) { let e = _els[id]; if (!e || !e.isConnected) e = _els[id] = document.getElementById(id); return e; }
function setText(id, t) { const e = el(id); if (e && e.textContent !== t) e.textContent = t; }
function setStyle(id, k, v) { const e = el(id); if (e && e.style[k] !== v) e.style[k] = v; }
