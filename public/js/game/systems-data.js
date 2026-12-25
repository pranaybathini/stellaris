// Data for the eight star systems.

// ============================================================================
// PART 4: 8 STAR SYSTEMS, PROCEDURAL UNIVERSE, HYPERSPACE FX & WEB AUDIO SYNTH
// ============================================================================

export const STAR_SYSTEMS = [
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
  },
  {
    id: 'PROXIMA',
    code: 'SYS-03',
    name: 'PROXIMA CRIMSON',
    starClass: 'CLASS M // RED DWARF SYSTEM',
    coords: [+84.1, -92.0, +112.8],
    mapPos: { x: 0.18, y: 0.68 },
    distanceLY: 12.6,
    chargeTime: 3.4,
    bgColor: 0x0b0205,
    sunColor: 0xff6b8b,
    sunDir: [0.48, 0.25, -0.84],
    description: 'Low-mass flare star bathing a tidally locked oceanic super-Earth in perpetual twilight crimson aurorae.',
    stars: [
      { name: 'Proxima Centauri R', radius: 48, pos: [420, 160, -820], color: 0xe11d48, accent: 0xfda4af }
    ],
    planets: [
      { name: 'Meridian Prime (Eyeball Ocean)', type: 1, radius: 48, pos: [-110, -10, -340], color: 0x0f172a, secondary: 0x881337, accent: 0xf43f5e, seed: 6.7 },
      { name: 'Sanguine II (Rust Moon)', type: 0, radius: 16, pos: [45, 22, -250], color: 0x9f1239, secondary: 0x4c0519, accent: 0xfb7185, seed: 1.9 }
    ],
    asteroidCount: 45,
    asteroidColor: 0x6b2138
  },
  {
    id: 'CRONUS',
    code: 'SYS-04',
    name: 'CRONUS MAJOR',
    starClass: 'CLASS F // RINGED GAS GIANT SECTOR',
    coords: [+312.7, +12.5, +204.0],
    mapPos: { x: 0.64, y: 0.36 },
    distanceLY: 27.9,
    chargeTime: 4.2,
    bgColor: 0x030710,
    sunColor: 0xfff4e0,
    sunDir: [0.72, 0.30, -0.62],
    description: 'Home to the colossal banded super-Jovian Cronus VI, encircled by a 400,000-kilometer ice and metallic shepherd-moon ring plane.',
    stars: [
      { name: 'Cronus Sol', radius: 54, pos: [760, 290, -960], color: 0xfef3c7, accent: 0x38bdf8 }
    ],
    planets: [
      { name: 'Cronus VI (Super-Jovian Giant)', type: 2, radius: 78, pos: [-80, -18, -460], color: 0xd97706, secondary: 0x1e3a8a, accent: 0x38bdf8, rings: { inner: 98, outer: 178, color: 0xe2e8f0, sec: 0x64748b, tilt: 0.42 }, seed: 8.3 },
      { name: 'Rhea IX (Shepherd Moon)', type: 0, radius: 15, pos: [110, 28, -320], color: 0x94a3b8, secondary: 0x475569, accent: 0xe2e8f0, seed: 2.8 },
      { name: 'Titanis (Haze Moon)', type: 1, radius: 22, pos: [-260, 42, -380], color: 0xb45309, secondary: 0x78350f, accent: 0xfbbf24, seed: 9.1 }
    ],
    asteroidCount: 80,
    asteroidColor: 0x64748b
  },
  {
    id: 'TALVAN',
    code: 'SYS-05',
    name: 'TALVAN EXPANSE',
    starClass: 'CLASS K // DESERT PLANETARY SYSTEM',
    coords: [+195.3, -140.6, -88.2],
    mapPos: { x: 0.38, y: 0.76 },
    distanceLY: 22.1,
    chargeTime: 3.9,
    bgColor: 0x0c0702,
    sunColor: 0xffb74d,
    sunDir: [-0.62, 0.35, -0.70],
    description: 'Arid amber planetary system featuring high-albedo equatorial dune seas and dense suspended silica dust atmospheres.',
    stars: [
      { name: 'Canopus Amber', radius: 52, pos: [-620, 280, -890], color: 0xf59e0b, accent: 0xfef3c7 }
    ],
    planets: [
      { name: 'Sereth Prime (Desert World)', type: 0, radius: 58, pos: [95, -20, -390], color: 0xea580c, secondary: 0x9a3412, accent: 0xfdba74, seed: 7.4 },
      { name: 'Qadesh (Barren Satellite)', type: 0, radius: 17, pos: [-85, 24, -280], color: 0x78350f, secondary: 0x451a03, accent: 0xf59e0b, seed: 3.9 }
    ],
    asteroidCount: 50,
    asteroidColor: 0x9a3412
  },
  {
    id: 'CRYOS',
    code: 'SYS-06',
    name: 'CRYOS TERMINUS',
    starClass: 'CLASS DA // ICY OUTER SYSTEM',
    coords: [+410.8, +88.4, +310.5],
    mapPos: { x: 0.82, y: 0.24 },
    distanceLY: 39.5,
    chargeTime: 4.5,
    bgColor: 0x010812,
    sunColor: 0xbff0ff,
    sunDir: [0.52, 0.45, -0.72],
    description: 'Deep-rim white dwarf remnant surrounded by nitrogen-glacier worlds, crystalline ring halos, and sub-zero cometary debris.',
    stars: [
      { name: 'Cryos White Dwarf', radius: 32, pos: [520, 310, -840], color: 0xe0f2fe, accent: 0x00e5ff }
    ],
    planets: [
      { name: 'Niflheim IX (Glacial World)', type: 0, radius: 50, pos: [-130, -15, -380], color: 0xbae6fd, secondary: 0x0284c7, accent: 0x00e5ff, rings: { inner: 64, outer: 108, color: 0xe0f2fe, sec: 0x38bdf8, tilt: -0.35 }, seed: 5.8 },
      { name: 'Ymir (Cryovolcanic Moon)', type: 0, radius: 19, pos: [80, -30, -290], color: 0x7dd3fc, secondary: 0x0369a1, accent: 0x38bdf8, seed: 2.3 }
    ],
    asteroidCount: 70,
    asteroidColor: 0x7dd3fc
  },
  {
    id: 'VULCAN',
    code: 'SYS-07',
    name: 'VULCAN FORGE',
    starClass: 'PROTO-DISK // DENSE ASTEROID FIELD',
    coords: [+275.0, -54.2, +148.9],
    mapPos: { x: 0.56, y: 0.62 },
    distanceLY: 31.0,
    chargeTime: 4.1,
    bgColor: 0x07060a,
    sunColor: 0xffaa66,
    sunDir: [-0.45, 0.50, -0.74],
    description: 'Cataclysmic planetary collision zone filled with high-velocity metallic planetesimals, molten core fragments, and automated mining relays.',
    stars: [
      { name: 'Vulcanus', radius: 50, pos: [-560, 340, -920], color: 0xf97316, accent: 0xfde047 }
    ],
    planets: [
      { name: 'Shattered Core Alpha', type: 0, radius: 34, pos: [40, -10, -340], color: 0x475569, secondary: 0xdc2626, accent: 0xf97316, rings: { inner: 46, outer: 96, color: 0x94a3b8, sec: 0x475569, tilt: 0.52 }, seed: 4.9 }
    ],
    asteroidCount: 165,
    asteroidColor: 0x64748b
  },
  {
    id: 'AETHERIA',
    code: 'SYS-08',
    name: 'AETHERIA VEIL',
    starClass: 'PULSAR // UNEXPLORED NEBULA REGION',
    coords: [+488.2, -12.0, +402.6],
    mapPos: { x: 0.86, y: 0.72 },
    distanceLY: 48.2,
    chargeTime: 4.7,
    bgColor: 0x080314,
    sunColor: 0xd8b4fe,
    sunDir: [0.35, 0.55, -0.75],
    description: 'Ionized violet-cyan emission nebula cradling a millisecond magnetar and exotic anomalous worlds rich in quantum isotopes.',
    stars: [
      { name: 'Aetheria Pulsar', radius: 28, pos: [380, 290, -780], color: 0xc084fc, accent: 0x00e5ff }
    ],
    planets: [
      { name: 'Xylos Anomaly (Exotic World)', type: 2, radius: 60, pos: [-120, -22, -410], color: 0x581c87, secondary: 0x0891b2, accent: 0x00e5ff, rings: { inner: 78, outer: 138, color: 0xc084fc, sec: 0x00e5ff, tilt: 0.48 }, seed: 9.8 },
      { name: 'Echo Station Moon', type: 1, radius: 20, pos: [115, 25, -300], color: 0x3b0764, secondary: 0x06b6d4, accent: 0xe879f9, seed: 6.1 }
    ],
    asteroidCount: 90,
    asteroidColor: 0x7e22ce
  }
];
