// Ship classes, liveries and module options, ported from the original STELLARIS simulator.
// Values are unchanged so the hangar keeps the same feel; combat stats are layered on top.

export const SHIP_CLASSES = {
  WRAITH: {
    id: 'WRAITH',
    name: 'WRAITH',
    role: 'Agile Interceptor',
    mass: 24,
    lore: 'Compact, high-G tactical interceptor engineered for rapid orbital interception and razor-sharp vector agility.',
    baseStats: { maxSpeed: 390, boostSpeed: 680, accel: 92, maneuver: 96, stability: 78, hyperCharge: 3.2, energyUse: 62 },
    defaults: {
      wingStyle: 'forward', wingtipStyle: 'laser_pods', hullDetail: 'stealth_chines',
      finStyle: 'twin_canted', equipStyle: 'none', engineType: 'twin', exhaustType: 'ion'
    }
  },
  PHANTOM: {
    id: 'PHANTOM',
    name: 'PHANTOM',
    role: 'Stealth Strike Fighter',
    mass: 31,
    lore: 'Faceted low-observable strike craft with angular radar-deflecting chines and suppressed thermal exhaust baffles.',
    baseStats: { maxSpeed: 365, boostSpeed: 640, accel: 86, maneuver: 88, stability: 85, hyperCharge: 3.5, energyUse: 58 },
    defaults: {
      wingStyle: 'stealth_angular', wingtipStyle: 'winglets', hullDetail: 'stealth_chines',
      finStyle: 'twin_canted', equipStyle: 'shield_pylons', engineType: 'twin', exhaustType: 'plasma'
    }
  },
  NOVA: {
    id: 'NOVA',
    name: 'NOVA',
    role: 'All-Purpose Explorer',
    mass: 42,
    lore: 'Versatile deep-space pathfinder balancing long-range hyperdrive efficiency, multi-role hardpoints, and responsive handling.',
    baseStats: { maxSpeed: 340, boostSpeed: 600, accel: 80, maneuver: 82, stability: 90, hyperCharge: 3.8, energyUse: 54 },
    defaults: {
      wingStyle: 'swept', wingtipStyle: 'winglets', hullDetail: 'ribbed',
      finStyle: 'twin_canted', equipStyle: 'sensor_array', engineType: 'twin', exhaustType: 'plasma'
    }
  },
  TITAN: {
    id: 'TITAN',
    name: 'TITAN',
    role: 'Heavy Dreadnought Corvette',
    mass: 88,
    lore: 'Heavily armored multi-engine command vessel built to withstand extreme radiation belts and sustained deep-core expeditions.',
    baseStats: { maxSpeed: 270, boostSpeed: 490, accel: 64, maneuver: 58, stability: 98, hyperCharge: 4.8, energyUse: 84 },
    defaults: {
      wingStyle: 'delta', wingtipStyle: 'vortex_fins', hullDetail: 'ribbed',
      finStyle: 'x_fins', equipStyle: 'shield_pylons', engineType: 'quad_heavy', exhaustType: 'plasma'
    }
  },
  SPECTRE: {
    id: 'SPECTRE',
    name: 'SPECTRE',
    role: 'Experimental Velocity Craft',
    mass: 28,
    lore: 'Needle-nosed experimental testbed integrating an annular ring-induction warp cowling for unmatched straight-line velocity.',
    baseStats: { maxSpeed: 440, boostSpeed: 780, accel: 98, maneuver: 76, stability: 74, hyperCharge: 2.7, energyUse: 78 },
    defaults: {
      wingStyle: 'delta', wingtipStyle: 'vortex_fins', hullDetail: 'dorsal_spine',
      finStyle: 'single_dorsal', equipStyle: 'none', engineType: 'ring_drive', exhaustType: 'antimatter'
    }
  },
  VOYAGER: {
    id: 'VOYAGER',
    name: 'VOYAGER',
    role: 'Long-Range Science Vessel',
    mass: 54,
    lore: 'Equipped with high-aspect sensor wings, ventral cartography arrays, and auxiliary fuel cells for uncharted sector surveys.',
    baseStats: { maxSpeed: 315, boostSpeed: 560, accel: 74, maneuver: 75, stability: 94, hyperCharge: 3.0, energyUse: 46 },
    defaults: {
      wingStyle: 'high_aspect', wingtipStyle: 'winglets', hullDetail: 'smooth_ceramic',
      finStyle: 'single_dorsal', equipStyle: 'sensor_array', engineType: 'single_core', exhaustType: 'ion'
    }
  }
};

export const PAINT_PRESETS = [
  { id: 'obsidian', name: 'Obsidian Black', primary: '#141923', secondary: '#090d14', accent: '#00e5ff', engine: '#00e5ff', canopy: '#00b4d8', finish: 'gunmetal' },
  { id: 'arctic', name: 'Arctic Titanium', primary: '#cbd5e1', secondary: '#475569', accent: '#38bdf8', engine: '#00e5ff', canopy: '#0284c7', finish: 'titanium' },
  { id: 'solar', name: 'Solar Amber', primary: '#27272a', secondary: '#18181b', accent: '#f59e0b', engine: '#ffab00', canopy: '#f59e0b', finish: 'titanium' },
  { id: 'ocean', name: 'Deep Ocean Blue', primary: '#0f294a', secondary: '#08172b', accent: '#00e5ff', engine: '#38bdf8', canopy: '#7dd3fc', finish: 'chrome' },
  { id: 'crimson', name: 'Crimson Vanguard', primary: '#450a14', secondary: '#1c060a', accent: '#ff2a55', engine: '#ff2a55', canopy: '#fb7185', finish: 'ceramic' },
  { id: 'emerald', name: 'Emerald Phantom', primary: '#0a2e22', secondary: '#051811', accent: '#00e676', engine: '#00e676', canopy: '#34d399', finish: 'gunmetal' },
  { id: 'pearl', name: 'Pearl White', primary: '#f1f5f9', secondary: '#334155', accent: '#00e5ff', engine: '#00e5ff', canopy: '#0ea5e9', finish: 'ceramic' },
  { id: 'violet', name: 'Galactic Violet', primary: '#24123b', secondary: '#11071f', accent: '#b388ff', engine: '#b388ff', canopy: '#c084fc', finish: 'chrome' }
];

export const MATERIAL_FINISHES = {
  titanium: { name: 'Brushed Titanium', metalness: 0.78, roughness: 0.30 },
  chrome:   { name: 'Dark Chrome',      metalness: 0.94, roughness: 0.12 },
  ceramic:  { name: 'Ceramic White',    metalness: 0.22, roughness: 0.18 },
  gunmetal: { name: 'Matte Gunmetal',   metalness: 0.62, roughness: 0.48 },
  gold:     { name: 'Metallic Gold',    metalness: 0.92, roughness: 0.18 }
};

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
    { id: '#00e5ff', name: 'Cherenkov Cyan' },
    { id: '#ffab00', name: 'Solar Amber' },
    { id: '#ff2a55', name: 'Crimson Nova' },
    { id: '#00e676', name: 'Emerald Ion' },
    { id: '#b388ff', name: 'Quantum Violet' }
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
export function computeEffectiveStats(cfg, powerAlloc) {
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

