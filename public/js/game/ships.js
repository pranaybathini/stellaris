// Ship classes, paint presets, material finishes, configuration options and effective-stat calculation.

// ============================================================================
// PART 3: SHIP CLASSES, MODULAR 3D SPACECRAFT BUILDER & HANGAR SHOWROOM
// ============================================================================

// Art spec: length / span / height in metres, registration code, livery and kit.
// `defaults` is applied when the class is picked, so it carries the class's signature livery as well as its kit.
// `kit` lists the options each class may use; resolveShipConfig() maps anything else to the class default.
export const SHIP_CLASSES = {
  WRAITH: {
    id: 'WRAITH',
    name: 'WRAITH',
    role: 'Agile Interceptor',
    mass: 24,
    lore: 'Compact, high-G tactical interceptor engineered for rapid orbital interception and razor-sharp vector agility.',
    baseStats: { maxSpeed: 390, boostSpeed: 680, accel: 92, maneuver: 96, stability: 78, hyperCharge: 3.2, energyUse: 62 },
    dims: { length: 14, span: 11, height: 3.2 },
    regCode: 'WR',
    engine: { core: '#CFE6FF', halo: '#4A86FF', coreScale: 1 },
    defaults: {
      wingStyle: 'forward', wingtipStyle: 'laser_pods', hullDetail: 'stealth_chines',
      finStyle: 'twin_canted', equipStyle: 'none', engineType: 'twin', exhaustType: 'ion',
      primaryColor: '#8C9196', secondaryColor: '#3B3F44', accentColor: '#C8561F',
      engineColor: '#4A86FF', canopyColor: '#6A8C7A', materialFinish: 'satin', decalPattern: 3
    },
    kit: {
      wingStyle: ['forward'], wingtipStyle: ['laser_pods', 'clean'], hullDetail: ['stealth_chines', 'smooth_ceramic', 'ribbed'],
      finStyle: ['twin_canted'], equipStyle: ['none', 'drop_tanks'], engineType: ['twin'], exhaustType: ['ion', 'plasma']
    }
  },
  PHANTOM: {
    id: 'PHANTOM',
    name: 'PHANTOM',
    role: 'Stealth Strike Fighter',
    mass: 31,
    lore: 'Faceted low-observable strike craft with angular radar-deflecting chines and suppressed thermal exhaust baffles.',
    baseStats: { maxSpeed: 365, boostSpeed: 640, accel: 86, maneuver: 88, stability: 85, hyperCharge: 3.5, energyUse: 58 },
    dims: { length: 15, span: 13, height: 2.2 },
    regCode: 'PH',
    engine: { core: '#D8CCFF', halo: '#6C5AA8', coreScale: 0.4 },
    defaults: {
      wingStyle: 'stealth_angular', wingtipStyle: 'clean', hullDetail: 'stealth_chines',
      finStyle: 'tailless', equipStyle: 'none', engineType: 'twin', exhaustType: 'plasma',
      primaryColor: '#2A2D31', secondaryColor: '#3B3F44', accentColor: '#4A4F56',
      engineColor: '#6C5AA8', canopyColor: '#C9A24A', materialFinish: 'matte', decalPattern: 0
    },
    kit: {
      wingStyle: ['stealth_angular'], wingtipStyle: ['clean'], hullDetail: ['stealth_chines'],
      finStyle: ['twin_canted', 'tailless'], equipStyle: ['none'], engineType: ['twin'], exhaustType: ['plasma']
    }
  },
  NOVA: {
    id: 'NOVA',
    name: 'NOVA',
    role: 'All-Purpose Explorer',
    mass: 42,
    lore: 'Versatile deep-space pathfinder balancing long-range hyperdrive efficiency, multi-role hardpoints, and responsive handling.',
    baseStats: { maxSpeed: 340, boostSpeed: 600, accel: 80, maneuver: 82, stability: 90, hyperCharge: 3.8, energyUse: 54 },
    dims: { length: 18, span: 14, height: 4.0 },
    regCode: 'NV',
    engine: { core: '#E4FAFF', halo: '#2CC6E0', coreScale: 1 },
    defaults: {
      wingStyle: 'swept', wingtipStyle: 'winglets', hullDetail: 'ribbed',
      finStyle: 'twin_canted', equipStyle: 'sensor_array', engineType: 'twin', exhaustType: 'plasma',
      primaryColor: '#D8D5CC', secondaryColor: '#3B3F44', accentColor: '#2CB5C8',
      engineColor: '#2CC6E0', canopyColor: '#6A8C7A', materialFinish: 'satin', decalPattern: 1
    },
    kit: {
      wingStyle: ['swept'], wingtipStyle: ['winglets', 'clean'], hullDetail: ['ribbed', 'smooth_ceramic', 'dorsal_spine'],
      finStyle: ['twin_canted', 'single_dorsal'], equipStyle: ['sensor_array', 'drop_tanks', 'shield_pylons', 'none'],
      engineType: ['twin'], exhaustType: ['plasma', 'ion']
    }
  },
  TITAN: {
    id: 'TITAN',
    name: 'TITAN',
    role: 'Heavy Dreadnought Corvette',
    mass: 88,
    lore: 'Heavily armored multi-engine command vessel built to withstand extreme radiation belts and sustained deep-core expeditions.',
    baseStats: { maxSpeed: 270, boostSpeed: 490, accel: 64, maneuver: 58, stability: 98, hyperCharge: 4.8, energyUse: 84 },
    dims: { length: 42, span: 20, height: 10 },
    regCode: 'TN',
    engine: { core: '#FFF3DC', halo: '#FF8C3A', coreScale: 1 },
    defaults: {
      wingStyle: 'delta', wingtipStyle: 'clean', hullDetail: 'ribbed',
      finStyle: 'x_fins', equipStyle: 'none', engineType: 'quad_heavy', exhaustType: 'plasma',
      primaryColor: '#B48A32', secondaryColor: '#3B3F44', accentColor: '#16171A',
      engineColor: '#FF8C3A', canopyColor: '#6A8C7A', materialFinish: 'satin', decalPattern: 0
    },
    kit: {
      wingStyle: ['delta'], wingtipStyle: ['clean'], hullDetail: ['ribbed', 'smooth_ceramic'],
      finStyle: ['x_fins'], equipStyle: ['none', 'drop_tanks'], engineType: ['quad_heavy'], exhaustType: ['plasma']
    }
  },
  SPECTRE: {
    id: 'SPECTRE',
    name: 'SPECTRE',
    role: 'Experimental Velocity Craft',
    mass: 28,
    lore: 'Needle-nosed experimental testbed integrating an annular ring-induction warp cowling for unmatched straight-line velocity.',
    baseStats: { maxSpeed: 440, boostSpeed: 780, accel: 98, maneuver: 76, stability: 74, hyperCharge: 2.7, energyUse: 78 },
    dims: { length: 22, span: 9, height: 9 },
    regCode: 'SP',
    engine: { core: '#FFFFFF', halo: '#C77DFF', coreScale: 1 },
    defaults: {
      wingStyle: 'delta', wingtipStyle: 'clean', hullDetail: 'dorsal_spine',
      finStyle: 'single_dorsal', equipStyle: 'none', engineType: 'ring_drive', exhaustType: 'antimatter',
      primaryColor: '#D8D5CC', secondaryColor: '#3B3F44', accentColor: '#16171A',
      engineColor: '#C77DFF', canopyColor: '#6A8C7A', materialFinish: 'gloss', decalPattern: 0
    },
    kit: {
      wingStyle: ['delta'], wingtipStyle: ['clean', 'vortex_fins'], hullDetail: ['dorsal_spine', 'smooth_ceramic'],
      finStyle: ['single_dorsal'], equipStyle: ['none'], engineType: ['ring_drive'], exhaustType: ['antimatter', 'plasma', 'ion']
    }
  },
  VOYAGER: {
    id: 'VOYAGER',
    name: 'VOYAGER',
    role: 'Long-Range Science Vessel',
    mass: 54,
    lore: 'Equipped with high-aspect sensor wings, ventral cartography arrays, and auxiliary fuel cells for uncharted sector surveys.',
    baseStats: { maxSpeed: 315, boostSpeed: 560, accel: 74, maneuver: 75, stability: 94, hyperCharge: 3.0, energyUse: 46 },
    dims: { length: 24, span: 26, height: 5 },
    regCode: 'VY',
    engine: { core: '#D6E4FF', halo: '#5B8CFF', coreScale: 1 },
    defaults: {
      wingStyle: 'high_aspect', wingtipStyle: 'winglets', hullDetail: 'smooth_ceramic',
      finStyle: 'single_dorsal', equipStyle: 'sensor_array', engineType: 'single_core', exhaustType: 'ion',
      primaryColor: '#D8D5CC', secondaryColor: '#3B3F44', accentColor: '#C8561F',
      engineColor: '#5B8CFF', canopyColor: '#6A8C7A', materialFinish: 'satin', decalPattern: 0
    },
    kit: {
      wingStyle: ['high_aspect'], wingtipStyle: ['winglets', 'clean'], hullDetail: ['smooth_ceramic'],
      finStyle: ['single_dorsal'], equipStyle: ['sensor_array', 'none'], engineType: ['single_core'], exhaustType: ['ion']
    }
  }
};

// Paints are dielectric.
export const PAINT_PRESETS = [
  { id: 'obsidian', name: 'Obsidian', primary: '#3B3F44', secondary: '#2A2D31', accent: '#8C9196', engine: '#4A86FF', canopy: '#6A8C7A', finish: 'matte' },
  { id: 'arctic', name: 'Arctic Titanium', primary: '#D8D5CC', secondary: '#A7A9AA', accent: '#3B3F44', engine: '#5B8CFF', canopy: '#6A8C7A', finish: 'satin' },
  { id: 'solar', name: 'Survey', primary: '#D8D5CC', secondary: '#3B3F44', accent: '#C8561F', engine: '#5B8CFF', canopy: '#6A8C7A', finish: 'satin' },
  { id: 'ocean', name: 'Corridor', primary: '#2A4A6B', secondary: '#3B3F44', accent: '#D8D5CC', engine: '#2CC6E0', canopy: '#6A8C7A', finish: 'satin' },
  { id: 'crimson', name: 'Oxblood', primary: '#5A1D1E', secondary: '#2A2D31', accent: '#D8D5CC', engine: '#FF8C3A', canopy: '#6A8C7A', finish: 'flake' },
  { id: 'emerald', name: 'Olive', primary: '#46503A', secondary: '#2A2D31', accent: '#B48A32', engine: '#4A86FF', canopy: '#6A8C7A', finish: 'matte' },
  { id: 'pearl', name: 'Pearl', primary: '#D8D5CC', secondary: '#3B3F44', accent: '#2A4A6B', engine: '#2CC6E0', canopy: '#6A8C7A', finish: 'gloss' },
  { id: 'violet', name: 'Aubergine', primary: '#34283A', secondary: '#2A2D31', accent: '#A7A9AA', engine: '#C77DFF', canopy: '#6A8C7A', finish: 'satin' }
];

// Whole-ship finishes: paint is m 0, metallic flake m 0.15. Chrome and gold are no longer whole-ship options.
export const MATERIAL_FINISHES = {
  satin: { name: 'Satin Paint', metalness: 0.0, roughness: 0.5 },
  gloss: { name: 'Gloss Ceramic', metalness: 0.0, roughness: 0.35 },
  matte: { name: 'Matte RAM', metalness: 0.0, roughness: 0.85 },
  flake: { name: 'Metallic Flake', metalness: 0.15, roughness: 0.42 }
};
// Finish ids saved by V1 builds map onto the new set, so old saves keep loading.
export const FINISH_ALIASES = { titanium: 'satin', ceramic: 'gloss', gunmetal: 'matte', chrome: 'flake', gold: 'flake' };

export function resolveFinish(id) {
  return MATERIAL_FINISHES[id] || MATERIAL_FINISHES[FINISH_ALIASES[id]] || MATERIAL_FINISHES.satin;
}

/** Copy of cfg with every kit option coerced to what the class allows (unknown class falls back to NOVA). */
export function resolveShipConfig(cfg) {
  const cls = SHIP_CLASSES[cfg && cfg.shipClass] || SHIP_CLASSES.NOVA;
  const out = { ...cls.defaults, ...cfg, shipClass: cls.id };
  for (const [key, allowed] of Object.entries(cls.kit)) {
    if (!allowed.includes(out[key])) out[key] = cls.defaults[key];
  }
  return out;
}

const hashStr = (s) => { let h = 2166136261; for (const ch of String(s)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };

/** Registration `CTC·{code}-{NNN}{letter}`, stable for a ship name and class (cfg.registration overrides when valid). */
export function registrationFor(cfg) {
  const cls = SHIP_CLASSES[cfg && cfg.shipClass] || SHIP_CLASSES.NOVA;
  const m = /^(?:CTC[·.\- ]?)?([A-Z]{2})-(\d{3})([A-Z])$/.exec(String(cfg && cfg.registration || '').toUpperCase());
  if (m && m[1] === cls.regCode) return { full: `CTC·${m[1]}-${m[2]}${m[3]}`, short: `${m[1]}-${m[2]}${m[3]}` };
  const h = hashStr(`${cfg && cfg.shipName || ''}|${cls.id}`);
  const num = String(h % 1000).padStart(3, '0');
  const letter = String.fromCharCode(65 + ((h >>> 10) % 26));
  const short = `${cls.regCode}-${num}${letter}`;
  return { full: `CTC·${short}`, short };
}

export const CONFIG_OPTIONS = {
  wingStyle: [
    { id: 'swept', name: 'Swept Aero' },
    { id: 'forward', name: 'Forward Interceptor' },
    { id: 'delta', name: 'Heavy Delta' },
    { id: 'high_aspect', name: 'High-Aspect Wing' },
    { id: 'stealth_angular', name: 'Stealth Diamond' }
  ],
  wingtipStyle: [
    { id: 'winglets', name: 'Vertical Winglets' },
    { id: 'laser_pods', name: 'Twin Pulse Pods' },
    { id: 'vortex_fins', name: 'Vortex Split-Fins' },
    { id: 'clean', name: 'Clean Sheared' }
  ],
  hullDetail: [
    { id: 'ribbed', name: 'Armored Ribbing' },
    { id: 'smooth_ceramic', name: 'Smooth Monocoque' },
    { id: 'dorsal_spine', name: 'Dorsal Conduit Spine' },
    { id: 'stealth_chines', name: 'Angular Stealth Chines' }
  ],
  finStyle: [
    { id: 'twin_canted', name: 'Twin Canted V-Tail' },
    { id: 'single_dorsal', name: 'Tall Dorsal Stabilizer' },
    { id: 'x_fins', name: 'Quad X-Stabilizers' },
    { id: 'tailless', name: 'Tailless Flying Wing' }
  ],
  equipStyle: [
    { id: 'sensor_array', name: 'Deep-Space Radome' },
    { id: 'drop_tanks', name: 'Deuterium Cells' },
    { id: 'shield_pylons', name: 'Shield Emitters' },
    { id: 'none', name: 'Streamlined (None)' }
  ],
  engineType: [
    { id: 'twin', name: 'Twin Vector Nozzles' },
    { id: 'single_core', name: 'Single Heavy Core' },
    { id: 'quad_heavy', name: 'Quad Thruster Array' },
    { id: 'ring_drive', name: 'Annular Ring Drive' }
  ],
  exhaustType: [
    { id: 'plasma', name: 'Plasma Plume' },
    { id: 'ion', name: 'Focused Ion Beam' },
    { id: 'antimatter', name: 'Antimatter Pulse' }
  ],
  emissionColor: [
    { id: '#4A86FF', name: 'Ion Blue' },
    { id: '#2CC6E0', name: 'Plasma Teal' },
    { id: '#FF8C3A', name: 'Fusion Amber' },
    { id: '#6C5AA8', name: 'Suppressed Violet' },
    { id: '#C77DFF', name: 'Antimatter Lilac' }
  ],
  decalPattern: [
    { id: 0, name: 'Clean Factory' },
    { id: 1, name: 'Twin Racing Stripes' },
    { id: 2, name: 'Vanguard Chevron' },
    { id: 3, name: 'Wingtip Tactical' },
    { id: 4, name: 'Squadron Asymmetric' }
  ]
};

// Compute effective performance stats based on Ship Class + Engine/Wing/Equipment + Power Routing
export function computeEffectiveStats(rawCfg, powerAlloc) {
  const cfg = resolveShipConfig(rawCfg);
  const base = SHIP_CLASSES[cfg.shipClass].baseStats;
  let speedMod = 1.0, accelMod = 1.0, manMod = 1.0, stabMod = 1.0, chargeMod = 1.0, energyMod = 1.0;

  if (cfg.engineType === 'single_core') { speedMod += 0.04; energyMod -= 0.08; }
  else if (cfg.engineType === 'twin') { accelMod += 0.06; manMod += 0.05; }
  else if (cfg.engineType === 'quad_heavy') { speedMod += 0.10; accelMod += 0.12; energyMod += 0.15; }
  else if (cfg.engineType === 'ring_drive') { speedMod += 0.16; chargeMod -= 0.18; energyMod += 0.18; }

  if (cfg.wingStyle === 'forward') { manMod += 0.10; stabMod -= 0.04; }
  else if (cfg.wingStyle === 'delta') { speedMod += 0.06; stabMod += 0.06; }
  else if (cfg.wingStyle === 'high_aspect') { stabMod += 0.10; energyMod -= 0.06; }
  else if (cfg.wingStyle === 'stealth_angular') { manMod += 0.06; speedMod += 0.04; }

  if (cfg.equipStyle === 'drop_tanks') { manMod -= 0.05; energyMod -= 0.12; }
  else if (cfg.equipStyle === 'shield_pylons') { stabMod += 0.08; energyMod += 0.07; }
  else if (cfg.equipStyle === 'sensor_array') { chargeMod -= 0.10; }

  const pEng = (powerAlloc ? powerAlloc.engines : 100) / 100;
  const pHyp = (powerAlloc ? powerAlloc.hyper : 100) / 100;
  const pAvi = (powerAlloc ? powerAlloc.avionics : 100) / 100;

  return {
    maxSpeed: Math.round(base.maxSpeed * speedMod * (0.75 + 0.25 * pEng)),
    boostSpeed: Math.round(base.boostSpeed * speedMod * (0.7 + 0.3 * pEng)),
    accel: Math.min(100, Math.round(base.accel * accelMod * (0.8 + 0.2 * pEng))),
    maneuver: Math.min(100, Math.round(base.maneuver * manMod * (0.8 + 0.2 * pAvi))),
    stability: Math.min(100, Math.round(base.stability * stabMod * (0.85 + 0.15 * pAvi))),
    hyperCharge: Math.max(1.5, +(base.hyperCharge * chargeMod / (0.7 + 0.3 * pHyp)).toFixed(1)),
    energyUse: Math.min(100, Math.round(base.energyUse * energyMod))
  };
}
