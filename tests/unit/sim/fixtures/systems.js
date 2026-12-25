// Copy of two STAR_SYSTEMS entries from public/game.html (Dec 22 2026), used as test fixtures for the scale model.
export const SOLARIS_HELIOS = [
  {
    id: 'SOLARIS',
    code: 'SYS-01',
    name: 'SOLARIS PRIME',
    starClass: 'CLASS O // BLUE HYPERGIANT',
    coords: [+142.4, -18.9, +64.1],
    mapPos: { x: 0.22, y: 0.32 },
    distanceLY: 0.0,
    chargeTime: 3.6,
    bgColor: 0x020612,
    sunColor: 0x99e5ff,
    sunDir: [0.65, 0.38, -0.65],
    description: 'Luminous blue hypergiant anchoring the Coreward Trade Corridor. Dominated by the sapphire ocean world Thalassa and its silicate ring system.',
    stars: [
      { name: 'Solaris A', radius: 68, pos: [650, 260, -980], color: 0x38bdf8, accent: 0xe0f2fe }
    ],
    planets: [
      { name: 'Thalassa IV (Ocean World)', type: 1, radius: 52, pos: [-160, -25, -420], color: 0x0369a1, secondary: 0x15803d, accent: 0x38bdf8, rings: { inner: 68, outer: 112, color: 0x7dd3fc, sec: 0x0284c7, tilt: 0.35 }, seed: 1.4 },
      { name: 'Vespera Minor (Cratered Moon)', type: 0, radius: 14, pos: [-65, 18, -290], color: 0x64748b, secondary: 0x334155, accent: 0x94a3b8, seed: 3.2 },
      { name: 'Hyperion VII (Ice Giant)', type: 2, radius: 38, pos: [340, -60, -580], color: 0x1d4ed8, secondary: 0x38bdf8, accent: 0x93c5fd, seed: 5.1 }
    ],
    asteroidCount: 55,
    asteroidColor: 0x475569
  },
  {
    id: 'HELIOS',
    code: 'SYS-02',
    name: 'HELIOS BINARY',
    starClass: 'CLASS G+K // BINARY STAR SYSTEM',
    coords: [+218.0, +44.2, -19.5],
    mapPos: { x: 0.42, y: 0.22 },
    distanceLY: 18.4,
    chargeTime: 3.8,
    bgColor: 0x090503,
    sunColor: 0xffd28a,
    sunDir: [-0.55, 0.42, -0.72],
    description: 'Gravitationally locked twin suns casting dual shadows across scorched volcanic worlds and golden silicate basins.',
    stars: [
      { name: 'Helios Alpha', radius: 58, pos: [-520, 240, -900], color: 0xfbbf24, accent: 0xfef08a },
      { name: 'Helios Beta',  radius: 38, pos: [-340, 170, -860], color: 0xf97316, accent: 0xffedd5 }
    ],
    planets: [
      { name: 'Pyros I (Scorched World)', type: 0, radius: 42, pos: [140, -15, -360], color: 0x7f1d1d, secondary: 0xf97316, accent: 0xfbbf24, seed: 2.1 },
      { name: 'Aurelia III (Golden Desert)', type: 0, radius: 56, pos: [-240, -40, -520], color: 0xd97706, secondary: 0x78350f, accent: 0xfde047, rings: { inner: 72, outer: 105, color: 0xfbbf24, sec: 0x92400e, tilt: -0.28 }, seed: 4.4 }
    ],
    asteroidCount: 65,
    asteroidColor: 0x78350f
  }
];
export const SOLARIS = SOLARIS_HELIOS[0];
export const HELIOS = SOLARIS_HELIOS[1];
