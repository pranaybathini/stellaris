// World registry: the relay stations that exist in a star system whatever mission runs (true scale).
// Stations are added to the star-system group as direct children, so the floating origin (loop.js rebase) moves them
// with everything else; their sim position is always (group.position + originShift) * 100.
// Missions and the HUD read currentSystem3D.userData.stations[key].
import { buildRelayStation } from './world-station.js';
import { M_PER_U } from './world-kit.js';

/**
 * home: station origin (hangar bay centre) in system render units. Kestrel sits on the SOLARIS launch point, so a
 * ship launched from the hangar (state.shipPos = 0,0,0) starts inside the Kestrel bay and departs through its mouth.
 */
export const STATIONS = {
  kestrel: { sys: 'SOLARIS', home: [0, 0, 0], variant: { name: 'KESTREL RELAY', code: 'R01', rings: 1, windows: 'warm' } },
  amber: { sys: 'HELIOS', home: [-30, 25, 300], variant: { name: 'AMBER GATE STATION', code: 'A02', rings: 2, windows: 'amber' } },
};

const toU = (v) => [v[0] / M_PER_U, v[1] / M_PER_U, v[2] / M_PER_U];

/** Build the stations of system `sysId` into `group` (a star-system group); returns { key: record }. */
export function buildStations(sysId, group) {
  const out = {};
  for (const [key, def] of Object.entries(STATIONS)) {
    if (def.sys !== sysId) continue;
    const s = buildRelayStation(def.variant);
    s.group.position.set(def.home[0], def.home[1], def.home[2]);
    s.group.userData.station = key;
    group.add(s.group);
    out[key] = {
      key, name: s.name, group: s.group, home: def.home.slice(),
      q: { x: 0, y: 0, z: 0, w: 1 }, // stations are not rotated in the system frame
      colliders: s.colliders, bound: s.bound, bay: s.bay, lanes: s.lanes,
      // ports: metres in the station frame, plus the same points in render units for mission scripts
      ports: s.ports.map((p) => ({ id: p.id, collar: p.collar, dock: p.dock, clamp: p.clamp, facing: p.facing,
        collarU: toU(p.collar), dockU: toU(p.dock), clampU: toU(p.clamp) })),
      update: s.update,
      pos: { x: 0, y: 0, z: 0 }, // sim metres, refreshed by liveStructures()
    };
  }
  group.userData.stations = out;
  return out;
}

const _list = [];
/** Structures of the current system for collision and warnings, with pos refreshed in sim metres. */
export function liveStructures(group, originShift) {
  _list.length = 0;
  const st = group && group.userData.stations; if (!st) return _list;
  for (const k in st) {
    const s = st[k], p = s.group.position;
    s.pos.x = (p.x + originShift.x) * M_PER_U; s.pos.y = (p.y + originShift.y) * M_PER_U; s.pos.z = (p.z + originShift.z) * M_PER_U;
    _list.push(s);
  }
  return _list;
}

const _ship = [0, 0, 0];
/** Animate stations (rings, lights, holding traffic); shipPos in render units (state.shipPos). */
export function updateStations(group, t, dt, shipPos) {
  const st = group && group.userData.stations; if (!st) return;
  for (const k in st) {
    const s = st[k], p = s.group.position;
    _ship[0] = (shipPos.x - p.x) * M_PER_U; _ship[1] = (shipPos.y - p.y) * M_PER_U; _ship[2] = (shipPos.z - p.z) * M_PER_U;
    const near = Math.hypot(_ship[0], _ship[1], _ship[2]) < 60000;
    s.group.visible = near;
    if (near) s.update(t, dt, _ship);
  }
}
