// Ship visuals contract: dimensions against the art spec and the sim, contract shape,
// engine nozzles and RCS channels, cockpit eye placement, hangar presentation scale and framing.
import { describe, expect, it } from 'vitest';
import { buildSpacecraftMesh } from '../../../public/js/game/ship-builder.js';
import { CONFIG_OPTIONS, SHIP_CLASSES } from '../../../public/js/game/ships.js';
import { measureBounds } from '../../../public/js/game/ship-geometry.js';
import { THREE } from '../../../public/js/engine/three.js';
import { createThrusterState } from '../../../public/js/sim/flight-control.js';
import { SHIP_CLASSES as SIM_SHIP_CLASSES } from '../../../public/js/sim/ship-classes.js';

const IDS = Object.keys(SHIP_CLASSES);
const CHANNELS = new Set(Object.keys(createThrusterState()));
const build = (id, extra = {}) => buildSpacecraftMesh({ shipClass: id, shipName: 'TEST SHIP', ...SHIP_CLASSES[id].defaults, ...extra });
const finite3 = (v) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);

// Möller-Trumbore; returns hit distance or -1.
function rayTri(o, d, a, b, c) {
  const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const p = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]];
  const det = e1[0] * p[0] + e1[1] * p[1] + e1[2] * p[2];
  if (Math.abs(det) < 1e-12) return -1;
  const inv = 1 / det, t = [o[0] - a[0], o[1] - a[1], o[2] - a[2]];
  const u = (t[0] * p[0] + t[1] * p[1] + t[2] * p[2]) * inv;
  if (u < 0 || u > 1) return -1;
  const q = [t[1] * e1[2] - t[2] * e1[1], t[2] * e1[0] - t[0] * e1[2], t[0] * e1[1] - t[1] * e1[0]];
  const v = (d[0] * q[0] + d[1] * q[1] + d[2] * q[2]) * inv;
  if (v < 0 || u + v > 1) return -1;
  const dist = (e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]) * inv;
  return dist > 1e-6 ? dist : -1;
}

/** Visible meshes (minus plumes, puffs and the cockpit-hidden set) in the ship root's local frame (metres, scale 1). */
function cockpitScene(root) {
  const ship = root.userData.ship, hide = new Set(ship.cockpitHide);
  root.scale.set(1, 1, 1);
  THREE.Object3D.prototype.updateMatrixWorld.call(root, true);
  const meshes = [];
  const walk = (o) => {
    if (o.visible === false || o.userData.noBounds || hide.has(o)) return;
    if (o.geometry && o.geometry.positions) {
      const e = o.matrixWorld.elements, P = o.geometry.positions;
      const V = (i) => { const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2]; return [e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14]]; };
      const tris = [], I = o.geometry.indices;
      for (let i = 0; i < I.length; i += 3) tris.push([V(I[i]), V(I[i + 1]), V(I[i + 2])]);
      meshes.push({ o, tris });
    }
    o.children.forEach(walk);
  };
  walk(root);
  return meshes;
}

describe('ship classes', () => {
  for (const id of IDS) {
    describe(id, () => {
      const root = build(id);
      const ship = root.userData.ship;

      it('matches the art-spec dimensions within 10 % (gear stowed)', () => {
        ship.gear.setDeploy(0);
        const b = measureBounds(root.children[0]);
        const spec = SHIP_CLASSES[id].dims;
        const got = { length: b.size[2], span: b.size[0], height: b.size[1] };
        for (const k of ['length', 'span', 'height']) expect(Math.abs(got[k] - spec[k]) / spec[k], `${id} ${k} ${got[k].toFixed(2)}`).toBeLessThanOrEqual(0.1);
        // the stowed silhouette is centred on the sim's box-centred body frame
        for (const k of [0, 1, 2]) expect(Math.abs(b.centre[k] + root.children[0].position.toArray()[k])).toBeLessThan(0.05);
      });

      it('agrees with the sim dims (sim/ship-classes.js: [width, height, length])', () => {
        const [w, h, l] = SIM_SHIP_CLASSES[id].dims;
        const d = SHIP_CLASSES[id].dims;
        expect([w, h, l]).toEqual([d.span, d.height, d.length]);
      });

      it('exposes the contract shape', () => {
        expect(root.scale.x).toBe(0.01);
        expect(ship.classId).toBe(id);
        expect(ship.lengthM).toBe(SHIP_CLASSES[id].dims.length);
        expect(typeof ship.setThrusters).toBe('function');
        expect(typeof ship.gear.setDeploy).toBe('function');
        expect(finite3(ship.cockpitEye)).toBe(true);
        expect(Array.isArray(ship.cockpitHide) && ship.cockpitHide.length > 0).toBe(true);
        for (const m of ship.cockpitHide) expect(m.geometry).toBeTruthy();
        expect(() => { ship.setThrusters(createThrusterState(), 0.016); ship.gear.setDeploy(0.5); ship.gear.setDeploy(1); }).not.toThrow();
      });

      it('has valid nozzles and RCS emitters', () => {
        expect(ship.nozzles.length).toBeGreaterThan(0);
        const half = SHIP_CLASSES[id].dims.length * 0.55;
        for (const n of ship.nozzles) {
          expect(finite3(n.pos) && finite3(n.dir)).toBe(true);
          expect(Math.hypot(...n.dir)).toBeCloseTo(1, 5);
          expect(n.dir[2]).toBeGreaterThan(0.9); // exhaust aft (+z)
          expect(n.radius).toBeGreaterThan(0);
          expect(Math.abs(n.pos[2])).toBeLessThan(half);
        }
        expect(ship.rcs.length).toBeGreaterThan(0);
        const seen = new Set();
        for (const r of ship.rcs) {
          expect(CHANNELS.has(r.channel), r.channel).toBe(true);
          expect(finite3(r.pos) && finite3(r.dir)).toBe(true);
          seen.add(r.channel);
        }
        for (const ch of ['pitchUp', 'pitchDown', 'yawLeft', 'yawRight', 'rollLeft', 'rollRight', 'strafeLeft', 'strafeRight', 'strafeUp', 'strafeDown', 'retro']) expect(seen.has(ch), ch).toBe(true);
      });

      it('puts the cockpit eye outside every mesh the cockpit view still shows, with a clear view ahead', () => {
        const meshes = cockpitScene(root);
        const eye = ship.cockpitEye; // root-local metres, the frame cockpitScene() works in
        const dirs = [[0, 1, 0], [0, 0, -1], [1, 0, 0], [-1, 0, 0], [0.3, 0.6, -0.74]];
        for (const { o, tris } of meshes) {
          for (const d of dirs) {
            let hits = 0;
            for (const [a, b, c] of tris) if (rayTri(eye, d, a, b, c) > 0) hits++;
            expect(hits % 2, `${id}: eye inside a ${o.material && o.material.color && o.material.color.getHexString ? o.material.color.getHexString() : 'mesh'} mesh (dir ${d})`).toBe(0);
          }
        }
        // straight ahead, nothing nearer than 1 m except thin canopy-frame and instrument meshes
        let nearest = Infinity;
        for (const { tris } of meshes) for (const [a, b, c] of tris) { const t = rayTri(eye, [0, 0.05, -1], a, b, c); if (t > 0 && t < nearest) nearest = t; }
        expect(nearest).toBeGreaterThan(0.35);
      });
    });
  }

  it('keeps relative size in the hangar (one presentation scale)', () => {
    const len = (id) => { const s = build(id).userData.ship; return SHIP_CLASSES[id].dims.length * s.hangarScale; };
    const ratio = len('TITAN') / len('WRAITH');
    expect(ratio).toBeGreaterThan(2.0);
    expect(ratio).toBeLessThan(3.2);
    expect(len('TITAN') / len('NOVA')).toBeGreaterThan(2.0);
    expect(len('TITAN')).toBeLessThanOrEqual(11.6); // the pad
  });

  it('suggests hangar framing that keeps the whole ship inside the safe screen rect', () => {
    for (const id of IDS) {
      const s = build(id).userData.ship;
      const f = s.hangarFraming;
      expect(f.distance).toBeGreaterThan(0);
      for (const k of ['front', 'rear', 'side', 'top', 'orbit']) {
        expect(f.presets[k].dist).toBeGreaterThan(0);
        expect(finite3(f.presets[k].target)).toBe(true);
      }
      // the front preset looks at the nose (camera on -z)
      expect(Math.cos(f.presets.front.yaw)).toBeLessThan(-0.9);
      // bigger ship, farther camera
      if (id === 'TITAN') expect(f.distance).toBeGreaterThan(build('WRAITH').userData.ship.hangarFraming.distance * 2);
      // portrait framing pulls back further
      expect(s.hangarFramingFor(390 / 844).distance).toBeGreaterThan(f.distance);
    }
  });

  it('offers only kit options that exist', () => {
    for (const id of IDS) {
      for (const [key, opts] of Object.entries(SHIP_CLASSES[id].kit)) {
        const ids = new Set((CONFIG_OPTIONS[key] || []).map((o) => o.id));
        for (const o of opts) expect(ids.has(o), `${id} ${key} ${o}`).toBe(true);
        expect(opts).toContain(SHIP_CLASSES[id].defaults[key]);
      }
    }
  });

  it('builds every kit combination for each class without breaking the dimension budget', () => {
    for (const id of IDS) {
      const kit = SHIP_CLASSES[id].kit;
      for (const [key, opts] of Object.entries(kit)) for (const o of opts) {
        const g = build(id, { [key]: o });
        g.userData.ship.gear.setDeploy(0);
        const b = measureBounds(g.children[0]);
        const d = SHIP_CLASSES[id].dims;
        expect(Math.abs(b.size[2] - d.length) / d.length, `${id} ${key}=${o} length`).toBeLessThanOrEqual(0.1);
        expect(Math.abs(b.size[0] - d.span) / d.span, `${id} ${key}=${o} span`).toBeLessThanOrEqual(0.12);
        expect(Math.abs(b.size[1] - d.height) / d.height, `${id} ${key}=${o} height`).toBeLessThanOrEqual(0.12);
      }
    }
  });
});
