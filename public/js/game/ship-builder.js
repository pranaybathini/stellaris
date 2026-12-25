// Spacecraft builder: buildSpacecraftMesh(config) -> group authored in metres, scaled 0.01 for flight.
// userData.ship is the contract the ship systems read.
import { THREE } from '../engine/three.js';
import { SHIP_CLASSES, registrationFor, resolveShipConfig } from './ships.js';
import { shipMaterials } from './ship-materials.js';
import { measureBounds } from './ship-geometry.js';
import { addEngine, addGear, addNavLights, addRcs, createRuntime } from './ship-systems.js';
import { buildPhantom, buildSpectre, buildWraith } from './ship-hull-light.js';
import { buildNova, buildTitan, buildVoyager } from './ship-hull-heavy.js';
import { HANGAR_DECK_Y, HANGAR_UNITS_PER_M, computeHangarFraming, hangarActive } from './hangar.js';

export const FLIGHT_SCALE = 0.01; // metres -> render units (METERS_PER_RENDER_UNIT = 100)

const BUILDERS = { WRAITH: buildWraith, PHANTOM: buildPhantom, NOVA: buildNova, TITAN: buildTitan, SPECTRE: buildSpectre, VOYAGER: buildVoyager };

/** Hangar presentation scale: one scale for every class (hangar.js), so relative size is preserved. */
export function hangarScaleFor() { return HANGAR_UNITS_PER_M; }

const add3 = (p, o) => [p[0] + o[0], p[1] + o[1], p[2] + o[2]];

export function buildSpacecraftMesh(rawCfg) {
  const cfg = resolveShipConfig(rawCfg || {});
  const cls = SHIP_CLASSES[cfg.shipClass];
  const reg = registrationFor(cfg);
  const mats = shipMaterials(cfg, cls.engine);
  const c = BUILDERS[cls.id](mats, cfg, reg);
  const body = c.g;

  const engines = c.engines.map((e) => addEngine(body, mats, e, cfg.exhaustType));
  const rcs = addRcs(body, mats, c.rcs.quads, c.rcs.k);
  const nav = addNavLights(body, mats, c.nav, c.navK);
  const gear = addGear(body, mats, c.gear.legs, c.gear.k);

  // Centre the stowed silhouette on the origin (the sim's body frame is box-centred). x stays on the centreline.
  gear.setDeploy(0);
  const stowed = measureBounds(body);
  const off = [0, -stowed.centre[1], -stowed.centre[2]];
  body.position.set(...off);
  gear.setDeploy(1);
  const standing = measureBounds(body);
  const standMinY = standing.min[1] + off[1];

  const root = new THREE.Group();
  root.add(body);
  root.scale.set(FLIGHT_SCALE, FLIGHT_SCALE, FLIGHT_SCALE);
  const runtime = createRuntime({ engines, rcs, nav, gear, mats, coreScale: cls.engine.coreScale, coreHex: cls.engine.core, extras: c.extras });
  runtime.reset();

  const ship = {
    classId: cls.id,
    lengthM: cls.dims.length,
    dims: { length: stowed.size[2], span: stowed.size[0], height: stowed.size[1] }, // measured, gear stowed
    registration: reg.full,
    nozzles: engines.map((e) => ({ pos: add3(e.pos, off), dir: e.dir.slice(), radius: e.radius })),
    rcs: rcs.emitters.map((r) => ({ pos: add3(r.pos, off), dir: r.dir.slice(), channel: r.channel })),
    cockpitEye: add3(c.eye, off),
    gear: {
      get t() { return gear.t; },
      legs: gear.legs.map((l) => ({ attach: add3(l.attach, off), length: l.length, main: l.main })),
      setDeploy: (t) => gear.setDeploy(t),
      setLandingLights: (on) => { gear.landingLights = !!on; },
    },
    setThrusters: (thrusters, dt) => runtime.setThrusters(thrusters, dt),
    setEngineState: (on) => runtime.setEngineState(on),
    runtime: runtime.state, // reducedMotion / strobes flags live here
    // 'auto' picks the hangar presentation while the hangar is shown, flight scale otherwise; 'hangar' | 'flight' force it.
    presentation: 'auto',
    hangarScale: hangarScaleFor(cls.dims.length, cls.dims.span),
    flightScale: FLIGHT_SCALE,
    standMinY,
    // Meshes to hide in the cockpit camera (canopy glass and any own-hull mesh around the eye). Instruments and
    // the canopy frame stay visible.
    cockpitHide: c.hide.slice(),
  };
  // Standing box in hangar world units (ship root at x = z = 0 on the deck), and the camera framing for it.
  {
    const s = ship.hangarScale, y0 = HANGAR_DECK_Y - standMinY * s;
    const min = [0, 1, 2].map((k) => (standing.min[k] + off[k]) * s + (k === 1 ? y0 : 0));
    const max = [0, 1, 2].map((k) => (standing.max[k] + off[k]) * s + (k === 1 ? y0 : 0));
    ship.hangarBox = { min, max };
    ship.hangarFraming = computeHangarFraming(min, max);
    ship.hangarFramingFor = (aspect, safe) => computeHangarFraming(min, max, safe ? { aspect, safe } : { aspect });
  }
  root.userData.ship = ship;
  root.userData.shipClass = cls.id;

  let lastMode = null;
  root.updateMatrixWorld = function updateShipMatrixWorld(force) {
    const mode = ship.presentation === 'auto' ? (hangarActive() ? 'hangar' : 'flight') : ship.presentation;
    if (mode === 'hangar') {
      const s = ship.hangarScale;
      this.scale.set(s, s, s);
      this.position.y = HANGAR_DECK_Y - standMinY * s; // stand on the gear, on the deck
      if (lastMode !== 'hangar') { gear.setDeploy(1); runtime.reset(); }
    } else {
      this.scale.set(FLIGHT_SCALE, FLIGHT_SCALE, FLIGHT_SCALE);
    }
    lastMode = mode;
    THREE.Object3D.prototype.updateMatrixWorld.call(this, force);
  };
  return root;
}
