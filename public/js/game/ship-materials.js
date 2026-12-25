// Ship material palette. Emissives only on engines, nav/strobe/landing lights and canopy instruments.
import { THREE } from '../engine/three.js';
import { resolveFinish } from './ships.js';

// Material.emissiveStrength (linear HDR) mirrors emissiveIntensity until the engine reads it.
export function setEmissive(mat, v) { mat.emissiveIntensity = v; mat.emissiveStrength = v; }

function mk(opts) {
  const m = new THREE.Material(opts);
  m.emissiveStrength = m.emissiveIntensity * (opts.emissive !== undefined ? 1 : 0);
  return m;
}
const emissive = (hex, v, extra = {}) => {
  const m = mk({ color: hex, emissive: hex, emissiveIntensity: v, metalness: 0, roughness: 0.3, ...extra });
  setEmissive(m, v);
  return m;
};

/** Build the material set for one ship. `eng` = class engine colours { core, halo }. */
export function shipMaterials(cfg, eng) {
  const f = resolveFinish(cfg.materialFinish);
  const paint = (color, secondary, extra = {}) => mk({
    color, secondaryColor: secondary, accentColor: cfg.accentColor, metalness: f.metalness, roughness: f.roughness, ...extra,
  });
  const halo = cfg.engineColor || eng.halo;
  return {
    primary: paint(cfg.primaryColor, cfg.secondaryColor, { decalPattern: Number(cfg.decalPattern) || 0 }),
    primaryPlain: paint(cfg.primaryColor, cfg.secondaryColor),
    secondary: paint(cfg.secondaryColor, cfg.primaryColor),
    accent: paint(cfg.accentColor, cfg.primaryColor),                     // pinstripes, bands: paint, never emissive
    graphite: mk({ color: '#3B3F44', metalness: 0, roughness: 0.45 }),
    charcoal: mk({ color: '#2A2D31', metalness: 0, roughness: 0.85 }),
    ceramic: mk({ color: '#D8D5CC', metalness: 0, roughness: 0.55 }),
    bareTi: mk({ color: '#A7A9AA', metalness: 1, roughness: 0.32 }),
    anodised: mk({ color: '#2E3135', metalness: 1, roughness: 0.38 }),
    gold: mk({ color: '#C9A24A', metalness: 1, roughness: 0.3 }),
    solar: mk({ color: '#151C26', metalness: 0.3, roughness: 0.2 }),
    radiator: mk({ color: '#24272B', metalness: 0.2, roughness: 0.6 }),
    louvre: mk({ color: '#141619', metalness: 0.2, roughness: 0.7 }),
    hazardY: mk({ color: '#C9A227', metalness: 0, roughness: 0.5 }),
    hazardK: mk({ color: '#16171A', metalness: 0, roughness: 0.6 }),
    white: mk({ color: '#E8E6E0', metalness: 0, roughness: 0.5 }),
    lowVis: mk({ color: '#4A4F56', metalness: 0, roughness: 0.8 }),
    fuelPort: mk({ color: '#C9A227', metalness: 0, roughness: 0.5 }),
    coolPort: mk({ color: '#2A5C9A', metalness: 0, roughness: 0.5 }),
    throat: mk({ color: '#050506', metalness: 0.5, roughness: 0.6 }),
    // Canopy: near-black glass with a faint tint, interior glow <= 0.03.
    glass: (() => {
      const c = new THREE.Color('#0B1014').lerp(new THREE.Color(cfg.canopyColor || '#6A8C7A'), 0.18);
      const m = mk({ color: '#000000', emissive: cfg.canopyColor || '#6A8C7A', metalness: 0.35, roughness: 0.04, opacity: 0.88, transparent: true });
      m.color.copy(c); setEmissive(m, 0.03);
      return m;
    })(),
    screen: emissive('#62D2E3', 0.4),
    navRed: emissive('#FF2A1F', 3.0),
    navGreen: emissive('#1FE07A', 3.0),
    navWhite: emissive('#FFFFFF', 2.0),
    strobe: emissive('#FFFFFF', 0.0),
    beacon: emissive('#FF3020', 0.0),
    amber: emissive('#FFB020', 0.0),
    landing: emissive('#FFFFFF', 0.0),
    flood: emissive('#FFF1DC', 1.0),
    conduit: emissive(halo, 0.25),
    ringInner: (() => { const m = mk({ color: '#C9A24A', emissive: halo, metalness: 1, roughness: 0.3 }); setEmissive(m, 0.1); return m; })(),
    engineCore: emissive(eng.core, 0.0, { metalness: 0.2, roughness: 0.4 }),
    plumeCore: emissive(eng.core, 0.0, { opacity: 0.6, transparent: true, additive: true }),
    plumeHalo: emissive(halo, 0.0, { opacity: 0.3, transparent: true, additive: true }),
    halo,
  };
}

/** Grey-white RCS puff: lit, never glowing; one instance per nozzle so each fades on its own. */
export function puffMaterial() {
  return mk({ color: '#D8DEE6', metalness: 0, roughness: 0.9, opacity: 0, transparent: true });
}
