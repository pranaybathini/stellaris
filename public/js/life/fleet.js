// Civilian fleet: vessel classes (true size, metres) and seeded identities (name, registration, faction,
// origin, destination). Pure data and a seeded generator; no DOM.

/**
 * lengthM: hull length; radiusM: separation radius (half the largest dimension); speed: cruise m/s on open legs;
 * accel: m/s^2 along the route; turn: heading response (1/s); lodM: within this range the ship gets a mesh and full
 * updates, beyond it it is a cheap point on its route; gearM: hull centre above the deck when landed (landers only).
 */
export const CLASSES = {
  bulk: { label: 'Bulk freighter', lengthM: 460, radiusM: 80, speed: 200, accel: 2.5, turn: 0.25, lodM: 45000 },
  freighter: { label: 'Freighter', lengthM: 118, radiusM: 24, speed: 150, accel: 4, turn: 0.5, lodM: 16000 },
  liner: { label: 'Passenger transport', lengthM: 96, radiusM: 20, speed: 170, accel: 5, turn: 0.6, lodM: 15000 },
  miner: { label: 'Mining barge', lengthM: 64, radiusM: 18, speed: 110, accel: 4, turn: 0.6, lodM: 11000 },
  science: { label: 'Science ship', lengthM: 58, radiusM: 22, speed: 140, accel: 5, turn: 0.7, lodM: 11000 },
  patrol: { label: 'Patrol cutter', lengthM: 34, radiusM: 10, speed: 120, accel: 12, turn: 1.4, lodM: 9000 },
  drone: { label: 'Repair drone', lengthM: 5, radiusM: 4, speed: 5, accel: 1.5, turn: 1.5, lodM: 2500 },
  lander: { label: 'Island shuttle', lengthM: 30, radiusM: 16, speed: 130, accel: 6, turn: 0.9, lodM: 9000, gearM: 3.4 },
  hopper: { label: 'Cargo lifter', lengthM: 42, radiusM: 21, speed: 110, accel: 5, turn: 0.7, lodM: 10000, gearM: 4.6 },
  racer: { label: 'Sprint racer', lengthM: 16, radiusM: 6, speed: 150, accel: 22, turn: 2.5, lodM: 7000 },
};

export const FACTION_REG = { kestrel: 'KR', harbour: 'TH', helios: 'HT', miners: 'MC', sanctum: 'AS', traders: 'FT' };
export const FACTION_NAME = {
  kestrel: 'Kestrel Relay Authority', harbour: 'Thalassa Harbour Guild', helios: 'Helios Traffic Authority',
  miners: "Cryos-Vulcan Miners' Combine", sanctum: 'Aetheria Sanctum', traders: "Free Traders' Circle",
};

// Original names. Big ships get long names, small craft short ones.
const NAMES = {
  bulk: ['Marrow Bell', 'Quiet Hesper', 'Long Tamsin', 'Oakum Star', 'Brindle Wake', 'Ninefold Grace', 'Saltmarsh Polly', 'Iron Lenore'],
  freighter: ['Corvina', 'Pell Harrow', 'Juniper Ash', 'Small Hours', 'Tolland Gray', 'Wicker Moon', 'Abel Fennick', 'Halfpenny', 'Dunmore', 'Sorrel Kite'],
  liner: ['Saint Avelline', 'Morrow Glass', 'Lady of Nerath', 'Tidewater Rose', 'Coral Evening', 'Hesketh Grand'],
  miner: ['Grubstake', 'Ore Mother', 'Cinder Ox', 'Pickaxe Annie', 'Slag Wren', 'Basalt Jack'],
  science: ['Patient Eye', 'Lantern Hypothesis', 'Ruth Calloway', 'Margin of Error', 'Sounding Line'],
  patrol: ['Vigil', 'Steadfast', 'Marshal Teo', 'Lookout', 'Keel', 'Warden Six'],
  drone: ['Tick', 'Mender', 'Wisp', 'Clamp', 'Bolt', 'Pip', 'Solder', 'Nib'],
  lander: ['Gull Taxi', 'Pier Hopper', 'Morning Ferry', 'Isla', 'Kelpie', 'Little Breaker', 'Spindrift'],
  hopper: ['Crate Lark', 'Heavy Lifting', 'Tern', 'Bulkhead Sal', 'Deckhand', 'Pallet Jack'],
  racer: ['Quickthorn', 'Redline Rosa', 'Skip Fast', 'Tallow Spark'],
};

const PLACES = {
  station: ['Hyperion jump point', 'Amber Gate', 'Vespera Minor', 'Thalassa IV orbit', 'Nerath Prime', 'Erebus Mining', 'Valkor Industrial', 'the ring field', 'Proxima relay'],
  base: ['Kestrel Relay', 'Nerath Prime', 'Valkor Industrial', 'Kharon Frontier', 'Erebus Mining', 'Thalassa orbit', 'the outer islands'],
  amber: ['Pyros I', 'Aurelia III', 'Kestrel Relay', 'Helios jump point', 'the twin-sun lane'],
};

const FACTIONS_BY_CLASS = {
  bulk: ['traders', 'traders', 'harbour'], freighter: ['traders', 'harbour', 'kestrel'], liner: ['harbour', 'kestrel'],
  miner: ['miners'], science: ['sanctum', 'kestrel'], patrol: ['kestrel'], drone: ['kestrel'], lander: ['harbour'],
  hopper: ['harbour', 'traders'], racer: ['traders'],
};

/**
 * A fresh identity for a vessel of class `cls` at `site` ('kestrel' | 'amber' | 'azure'). rng: createRng() stream.
 * `taken` (optional Set) holds names in use: the name moves on through the class list until it is free.
 * Returns { name, reg, faction, origin, destination }.
 */
export function makeIdentity(rng, cls, site, taken = null) {
  const names = NAMES[cls] || NAMES.freighter;
  let name = rng.pick(names);
  for (let i = 0; taken && taken.has(name) && i < names.length * 2; i++) name = names[(names.indexOf(name) + 1) % names.length];
  let faction = rng.pick(FACTIONS_BY_CLASS[cls] || ['traders']);
  if (site === 'amber' && (faction === 'kestrel' || faction === 'harbour')) faction = 'helios';
  const reg = `${FACTION_REG[faction]}-${String(rng.int(100, 9899)).padStart(4, '0')}`;
  const places = PLACES[site === 'azure' ? 'base' : site === 'amber' ? 'amber' : 'station'];
  const origin = rng.pick(places);
  let destination = rng.pick(places);
  if (destination === origin) destination = places[(places.indexOf(origin) + 1) % places.length];
  return { name, reg, faction, origin, destination };
}
