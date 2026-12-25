import { describe, it, expect } from 'vitest';
import { THREE } from '../../../public/js/engine/three.js';
import { buildSpacecraftMesh } from '../../../public/js/game/ship-builder.js';
import { HANGAR_UNITS_PER_M } from '../../../public/js/game/hangar.js';
import {
  applyHangarPreset, clearCockpitEye, cockpitHiddenSet, eyeIsClear, hangarCameraPose, hangarView, setCockpitView, shipRadius,
} from '../../../public/js/game/camera.js';

const build = (shipClass) => buildSpacecraftMesh({ shipClass });

describe('shipRadius applies the 0.01 flight scale once', () => {
  it('is the hull half-extent in render units, whatever scale the group had when first measured', () => {
    for (const cls of ['WRAITH', 'TITAN']) {
      const fresh = build(cls), hangar = build(cls);
      hangar.scale.set(HANGAR_UNITS_PER_M, HANGAR_UNITS_PER_M, HANGAR_UNITS_PER_M); // as left by a hangar frame
      const half = fresh.userData.ship.dims.length / 2 * 0.01;
      expect(shipRadius(fresh)).toBeGreaterThan(half * 0.95);
      expect(shipRadius(fresh)).toBeLessThan(half * 1.6);
      expect(shipRadius(hangar)).toBeCloseTo(shipRadius(fresh), 6);
      expect(shipRadius(fresh)).toBeCloseTo(shipRadius(fresh), 12); // cached, stable
    }
  });
});

describe('hangar camera framing', () => {
  const band = { top: 48, bottom: 430 };
  it('zoom limits scale with the class (Wraith about 3.6-6.3, Titan up to about 16 at 960x540)', () => {
    const w = hangarView(build('WRAITH'), 960, 540, band), t = hangarView(build('TITAN'), 960, 540, band);
    expect(w.min).toBeGreaterThan(3); expect(w.max).toBeLessThan(7);
    expect(t.max).toBeGreaterThan(14); expect(t.max).toBeLessThan(18);
    expect(w.min).toBeLessThanOrEqual(Math.min(...Object.values(w.framing.presets).map((p) => p.dist)));
  });
  it('FRONT puts the camera ahead of the nose (-Z) and ENGINES behind the tail (+Z)', () => {
    const ship = build('NOVA'), v = hangarView(ship, 960, 540, band), st = {};
    const pos = new THREE.Vector3(), look = new THREE.Vector3();
    applyHangarPreset(st, v, 'front');
    hangarCameraPose(v, st.orbitYaw, st.orbitPitch, st.orbitDist, pos, look);
    expect(pos.z).toBeLessThan(ship.userData.ship.hangarBox.min[2]);
    applyHangarPreset(st, v, 'rear');
    hangarCameraPose(v, st.orbitYaw, st.orbitPitch, st.orbitDist, pos, look);
    expect(pos.z).toBeGreaterThan(ship.userData.ship.hangarBox.max[2]);
  });
  it('clamps the distance to the view limits and caches per viewport', () => {
    const ship = build('WRAITH'), v = hangarView(ship, 960, 540, band);
    const d = hangarCameraPose(v, 0, 0.2, 100, new THREE.Vector3(), new THREE.Vector3());
    expect(d).toBe(v.max);
    expect(hangarView(ship, 960, 540, band)).toBe(v);
    expect(hangarView(ship, 390, 844, { top: 92, bottom: 682 })).not.toBe(v);
  });
});

describe('cockpit view', () => {
  it('hides the authored cockpitHide meshes on entry and restores them on exit', () => {
    const ship = build('TITAN'), list = ship.userData.ship.cockpitHide;
    expect(list.length).toBeGreaterThan(0);
    expect([...cockpitHiddenSet(ship)]).toEqual(list);
    setCockpitView(ship, true);
    expect(list.every((o) => o.visible === false)).toBe(true);
    setCockpitView(ship, false);
    expect(list.every((o) => o.visible !== false)).toBe(true);
  });
  it('uses the authored canopy eye when its forward view is clear, else the ray-cast fallback', () => {
    for (const cls of ['WRAITH', 'PHANTOM', 'NOVA', 'TITAN', 'SPECTRE', 'VOYAGER']) {
      const ship = build(cls), eye = clearCockpitEye(ship), authored = ship.userData.ship.cockpitEye;
      if (ship.userData._eyeAuthored) expect(eye).toEqual(authored);
      else expect(eye[1]).toBeGreaterThan(authored[1]);
    }
  });
  it('eyeIsClear is false behind a wall and true in the open', () => {
    const wall = Float32Array.from([-5, -5, -2, 5, -5, -2, 0, 5, -2]);
    expect(eyeIsClear(wall, 0, 0, 0)).toBe(false);
    expect(eyeIsClear(new Float32Array(0), 0, 0, 0)).toBe(true);
  });
});
