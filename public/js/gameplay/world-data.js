// Gameplay view of the Stellaris world: the eight systems, their bodies, the stations,
// the five Thalassa IV bases and the factions. Mirrors STAR_SYSTEMS / BASES in
// game/systems-data.js and game/universe.js so contracts can be generated without the engine.
// Pure data. If the universe module changes a name or adds a body, update it here.

export const FACTIONS = [
  { id: 'kestrel', name: 'Kestrel Relay Authority', short: 'KRA', contact: 'Kestrel Relay Control' },
  { id: 'harbour', name: 'Thalassa Harbour Guild', short: 'THG', contact: 'Harbour dispatch' },
  { id: 'helios', name: 'Helios Traffic Authority', short: 'HTA', contact: 'Amber Gate dispatch' },
  { id: 'miners', name: "Cryos-Vulcan Miners' Combine", short: 'CVMC', contact: 'Combine foreman' },
  { id: 'sanctum', name: 'Aetheria Sanctum', short: 'SANCTUM', contact: 'Sanctum archivist' },
  { id: 'traders', name: "Free Traders' Circle", short: 'FTC', contact: 'Circle broker' },
  // Hostile during the campaign; offers work only after the truce ending of The Long Quiet.
  { id: 'ashen', name: 'Ashen Reach', short: 'ASHEN', contact: 'Reach go-between', hostileUntil: 'truce' }
];

const sys = (id, name, coords, distanceLY, chargeTime, hazard, asteroidCount, bodies) =>
  ({ id, name, coords, distanceLY, chargeTime, hazard, asteroidCount, bodies });
const body = (id, name, kind, note) => ({ id, name, kind, note });

export const SYSTEMS = [
  sys('SOLARIS', 'Solaris Prime', [142.4, -18.9, 64.1], 0, 3.6, 0.05, 55, [
    body('thalassa-iv', 'Thalassa IV', 'ocean', 'Ocean world, silicate rings, five bases'),
    body('vespera-minor', 'Vespera Minor', 'moon', 'Cratered moon'),
    body('hyperion-vii', 'Hyperion VII', 'giant', 'Ice giant, corridor jump point')
  ]),
  sys('HELIOS', 'Helios Binary', [218.0, 44.2, -19.5], 18.4, 3.8, 0.1, 65, [
    body('pyros-i', 'Pyros I', 'rocky', 'Scorched world'),
    body('aurelia-iii', 'Aurelia III', 'rocky', 'Golden desert, ringed')
  ]),
  sys('PROXIMA', 'Proxima Crimson', [84.1, -92.0, 112.8], 12.6, 3.4, 0.3, 45, [
    body('meridian-prime', 'Meridian Prime', 'ocean', 'Tidally locked eyeball ocean'),
    body('sanguine-ii', 'Sanguine II', 'moon', 'Rust moon')
  ]),
  sys('CRONUS', 'Cronus Major', [312.7, 12.5, 204.0], 27.9, 4.2, 0.2, 80, [
    body('cronus-vi', 'Cronus VI', 'giant', 'Banded super-Jovian, 400,000 km ring plane'),
    body('rhea-ix', 'Rhea IX', 'moon', 'Shepherd moon'),
    body('titanis', 'Titanis', 'moon', 'Haze moon')
  ]),
  sys('TALVAN', 'Talvan Expanse', [195.3, -140.6, -88.2], 22.1, 3.9, 0.4, 50, [
    body('sereth-prime', 'Sereth Prime', 'rocky', 'Desert world, dune seas'),
    body('qadesh', 'Qadesh', 'moon', 'Barren satellite')
  ]),
  sys('CRYOS', 'Cryos Terminus', [410.8, 88.4, 310.5], 39.5, 4.5, 0.25, 70, [
    body('niflheim-ix', 'Niflheim IX', 'rocky', 'Glacial world, crystalline rings'),
    body('ymir', 'Ymir', 'moon', 'Cryovolcanic moon')
  ]),
  sys('VULCAN', 'Vulcan Forge', [275.0, -54.2, 148.9], 31.0, 4.1, 0.5, 165, [
    body('shattered-core-alpha', 'Shattered Core Alpha', 'rocky', 'Collision remnant, debris rings')
  ]),
  sys('AETHERIA', 'Aetheria Veil', [488.2, -12.0, 402.6], 48.2, 4.7, 0.3, 90, [
    body('xylos-anomaly', 'Xylos Anomaly', 'giant', 'Exotic world in the nebula'),
    body('echo-station-moon', 'Echo Station Moon', 'ocean', 'Anomalous moon')
  ])
];

// Dockable stations. `requires` = campaign mission that must be done before the station takes contracts.
export const STATIONS = [
  { id: 'kestrel', name: 'Kestrel Relay', sys: 'SOLARIS', faction: 'kestrel',
    produces: ['relay beacons', 'sealed data cores'], needs: ['fresh produce', 'spare thruster parts'] },
  { id: 'amber', name: 'Amber Gate Station', sys: 'HELIOS', faction: 'helios',
    produces: ['solar foils', 'golden silicate glass'], needs: ['water casks', 'relay beacons'] },
  { id: 'vulcan-relay', name: 'Vulcan Mining Relay', sys: 'VULCAN', faction: 'miners', requires: 'm8',
    produces: ['refined metals'], needs: ['drill heads', 'medical stock'] },
  { id: 'sanctum', name: 'Aetheria Sanctum', sys: 'AETHERIA', faction: 'sanctum', requires: 'm9',
    produces: ['archive slates'], needs: ['instrument crystals', 'fresh produce'] }
];

// Landable bases on Thalassa IV (BASES in game.html). Pad sizes are in metres.
export const BASES = [
  { id: 'nerath', name: 'Nerath Prime', sys: 'SOLARIS', body: 'thalassa-iv', faction: 'harbour', terrain: 'coastal industrial',
    avail: 'CLEARED', padRadius: 22, produces: ['water casks', 'kelp protein'], needs: ['medical stock', 'harbour crane parts'] },
  { id: 'valkor', name: 'Valkor Industrial', sys: 'SOLARIS', body: 'thalassa-iv', faction: 'harbour', terrain: 'rocky plateau',
    avail: 'CLEARED', padRadius: 35, produces: ['machine parts', 'turbine blades'], needs: ['coolant', 'ore concentrate'] },
  { id: 'erebus', name: 'Erebus Mining', sys: 'SOLARIS', body: 'thalassa-iv', faction: 'miners', terrain: 'volcanic basin',
    avail: 'LIMITED - HEAVY TRAFFIC', padRadius: 25, produces: ['ore concentrate', 'basalt fibre'], needs: ['drill heads', 'medical stock'] },
  { id: 'azure', name: 'Azure Deep Port', sys: 'SOLARIS', body: 'thalassa-iv', faction: 'harbour', terrain: 'island archipelago',
    avail: 'CLEARED', padRadius: 23, produces: ['desalination membranes', 'cryo-packed seafood'], needs: ['navigation buoys', 'machine parts'] },
  { id: 'kharon', name: 'Kharon Frontier', sys: 'SOLARIS', body: 'thalassa-iv', faction: 'kestrel', terrain: 'alpine highlands',
    avail: 'CLEARED - HIGH WINDS', padRadius: 24, produces: ['atmospheric research cores', 'sealed sensor arrays'], needs: ['thermal shelters', 'power cells'] }
];

// Goods: mass of one standard load (tonnes) and fragility 0..1 (1 = breaks if you look at it).
export const GOODS = {
  'relay beacons': { massT: 3, fragility: 0.4 },
  'sealed data cores': { massT: 0.5, fragility: 0.3 },
  'fresh produce': { massT: 4, fragility: 0.35 },
  'spare thruster parts': { massT: 5, fragility: 0.15 },
  'solar foils': { massT: 2, fragility: 0.55 },
  'golden silicate glass': { massT: 3, fragility: 0.9 },
  'water casks': { massT: 7, fragility: 0.05 },
  'refined metals': { massT: 9, fragility: 0.02 },
  'drill heads': { massT: 6, fragility: 0.1 },
  'medical stock': { massT: 2, fragility: 0.6 },
  'archive slates': { massT: 1, fragility: 0.85 },
  'instrument crystals': { massT: 0.8, fragility: 0.95 },
  'kelp protein': { massT: 5, fragility: 0.1 },
  'harbour crane parts': { massT: 8, fragility: 0.1 },
  'machine parts': { massT: 6, fragility: 0.15 },
  'turbine blades': { massT: 5, fragility: 0.45 },
  'coolant': { massT: 6, fragility: 0.2 },
  'ore concentrate': { massT: 10, fragility: 0.02 },
  'basalt fibre': { massT: 4, fragility: 0.1 },
  'desalination membranes': { massT: 3, fragility: 0.5 },
  'cryo-packed seafood': { massT: 4, fragility: 0.5 },
  'navigation buoys': { massT: 5, fragility: 0.25 },
  'atmospheric research cores': { massT: 1.5, fragility: 0.8 },
  'sealed sensor arrays': { massT: 2, fragility: 0.7 },
  'thermal shelters': { massT: 4, fragility: 0.15 },
  'power cells': { massT: 3, fragility: 0.3 }
};

export const LY_PER_COORD = 0.1;

/** Light years between two systems (Solaris to Aetheria is about 48 LY, as the map says). */
export function lyBetween(a, b) {
  if (!a || !b || a.id === b.id) return 0;
  const [x1, y1, z1] = a.coords, [x2, y2, z2] = b.coords;
  return Math.hypot(x1 - x2, y1 - y2, z1 - z2) * LY_PER_COORD;
}

/** The default world-state object the generators take. Clone before mutating. */
export function defaultWorld(overrides = {}) {
  return {
    seed: 'stellaris-v2',
    day: 1,
    systems: SYSTEMS,
    stations: STATIONS,
    bases: BASES,
    factions: FACTIONS,
    goods: GOODS,
    flags: { done: [], finale: null },
    conditions: { weather: {}, raiderActivity: 0.2 },
    player: { rank: 0, shipClass: 'NOVA', modules: [], cargoT: 8, location: { sys: 'SOLARIS', at: 'kestrel' }, reputation: {}, visited: [] },
    ...overrides
  };
}
