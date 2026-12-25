import { describe, it, expect } from 'vitest';
import { BAY, buildRelayStation } from '../../../public/js/game/world-station.js';
import { sphereBox, sweepStructures, timeToStructure } from '../../../public/js/game/world-collide.js';
import { boxCollider } from '../../../public/js/game/world-kit.js';
import { STATIONS } from '../../../public/js/game/world.js';

// Contact radius used by collision.js structureRadius(): half the width, or 0.3 of the length if longer.
const TITAN_R = 0.5 * Math.max(20, 0.6 * 42), NOVA_R = 0.5 * Math.max(11, 0.6 * 14);
const asStructure = (s, pos = { x: 0, y: 0, z: 0 }) => ({ name: s.name, pos, q: { x: 0, y: 0, z: 0, w: 1 }, colliders: s.colliders, bound: s.bound });

describe('box colliders', () => {
  it('sphereBox: depth and outward normal from a face, an edge and from inside', () => {
    const b = boxCollider([0, 0, 0], [10, 5, 5]), n = [0, 0, 0];
    expect(sphereBox(n, [0, 7, 0], 3, b)).toBeCloseTo(1, 9); expect(n).toEqual([0, 1, 0]);
    expect(sphereBox(n, [0, 9, 0], 3, b)).toBe(0);
    expect(sphereBox(n, [9.5, 0, 0], 1, b)).toBeCloseTo(1.5, 9); expect(n[0]).toBe(1);
    const r = boxCollider([0, 0, 0], [10, 1, 1], { yaw: Math.PI / 2 }); // long axis now along z
    expect(sphereBox(n, [0, 0, 9], 1, r)).toBeGreaterThan(0);
    expect(sphereBox(n, [9, 0, 0], 1, r)).toBe(0);
  });
});

describe('Kestrel Relay (true scale)', () => {
  const s = buildRelayStation(), st = asStructure(s);
  it('has a hangar bay a Titan fits in, two docking ports and a departure lane', () => {
    expect(2 * BAY.halfW).toBeGreaterThan(42 * 2);    // twice a Titan's length across
    expect(2 * BAY.halfH).toBeGreaterThan(2 * TITAN_R);
    expect(s.ports.map((p) => p.id)).toEqual(['D1', 'D2']);
    expect(s.lanes[0]).toMatchObject({ id: 'DEPART', from: [0, 0, -BAY.halfD] });
    expect(STATIONS.kestrel).toMatchObject({ sys: 'SOLARIS', home: [0, 0, 0] }); // bay centre = launch point
  });
  it('a ship launched at the bay centre is clear of every wall and flies out of the mouth untouched', () => {
    for (const r of [NOVA_R, TITAN_R]) {
      expect(sweepStructures([st], { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0.01 }, r)).toBeNull();
      expect(sweepStructures([st], { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -3000 }, r)).toBeNull();
    }
  });
  it('stops a ship flying into the back wall, pushed clear with the normal pointing back into the bay', () => {
    const h = sweepStructures([st], { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 200 }, NOVA_R);
    expect(h).not.toBeNull();
    expect(h.normal.z).toBeLessThan(-0.99);
    expect(h.pos.z + NOVA_R).toBeLessThanOrEqual(BAY.halfD + 0.1);
  });
  it('docking ports: dock point 42 m in front of the collar, clear of the station for a Titan, approach lane open', () => {
    for (const p of s.ports) {
      expect(p.collar[2] - p.dock[2]).toBeCloseTo(42.5, 6);
      const d = { x: p.dock[0], y: p.dock[1], z: p.dock[2] };
      expect(sweepStructures([st], d, { x: d.x, y: d.y, z: -2600 }, TITAN_R)).toBeNull();
      // clamped: the ship's centre half a Titan length + 2 m out from the collar must not be inside a wall
      const c = { x: p.collar[0], y: 0, z: p.collar[2] - 23 };
      expect(sweepStructures([st], c, { x: c.x, y: 0, z: c.z - 0.01 }, 0.5 * 20)).toBeNull();
    }
  });
  it('warns before a hull meets the station: 100 m/s at a docking module gives a time to impact', () => {
    const t = timeToStructure([st], { x: 170, y: 0, z: -400 }, { x: 0, y: 0, z: 100 }, NOVA_R, 8);
    expect(t).not.toBeNull();
    expect(t.t).toBeGreaterThan(3); expect(t.t).toBeLessThan(8);
    expect(timeToStructure([st], { x: 0, y: 0, z: -400 }, { x: 0, y: 0, z: -100 }, NOVA_R, 8)).toBeNull(); // flying away
  });
  it('Amber Gate is the same kit with two hab rings', () => {
    const a = buildRelayStation(STATIONS.amber.variant);
    expect(a.name).toBe('AMBER GATE STATION');
    expect(a.colliders.length).toBeGreaterThan(s.colliders.length); // the second ring adds segments
  });
});
