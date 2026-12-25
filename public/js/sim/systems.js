// Scale model and corrected astronomy for the eight star systems.
//
// One rule: every number the player can verify by flying (radius, altitude, distance, speed, surface gravity,
// atmosphere) is the simulation number. Stars are the one declared exception: they are compressed proxies in the
// scene (you cannot fly to a photosphere); their catalogue values (class, temperature, radius in R☉, luminosity,
// mass) are real astrophysics and are labelled as catalogue data.
//
// Coordinates:
//   scene data units (STAR_SYSTEMS pos/radius)  × METERS_PER_DATA_UNIT  = simulation metres (float64, system frame)
//   simulation metres − floating origin         ÷ METERS_PER_RENDER_UNIT = render units (float32 on the GPU)
import { makeBody, soiRadius } from './gravity.js';
import { createAtmosphere } from './atmosphere.js';

export const METERS_PER_RENDER_UNIT = 100;           // today's HUD rule: 1 render unit = 0.1 km
export const SCENE_K = 2000;                         // game.html: world = data × K render units
export const METERS_PER_DATA_UNIT = SCENE_K * METERS_PER_RENDER_UNIT; // 200 km
export const R_SUN_KM = 695700, T_SUN = 5772, G = 6.674e-11, M_SUN = 1.989e30;

export const STAR_HAZARD_FACTOR = 1.6;   // exclusion boundary = 1.6 × proxy radius (corona / radiation zone)
export const STAR_HAZARD_ACCEL = 40;     // m/s² of (compressed) stellar gravity at the exclusion boundary
// A star's gravity well ends at 4 × its hazard radius (fading from 2.4 ×, where the pull is still 6.9 m/s²). Every
// planet orbits at 120,000 km or more, beyond every star's well, so a star never pulls on traffic between the worlds.
export const STAR_WELL_FACTOR = 4;

/** L/L☉ from Stefan–Boltzmann: L = R² T⁴ in solar units. */
export const luminosity = (rSun, teff) => rSun * rSun * Math.pow(teff / T_SUN, 4);
/** Surface gravity of a uniform sphere: g = 4/3 π G ρ R. */
export const gFromDensity = (rho, radiusM) => 4 / 3 * Math.PI * G * rho * radiusM;

// ---- stellar catalogue (real astrophysics; player-facing) ----
export const STAR_CATALOGUE = {
  'Solaris A':          { cls: 'O9.5 Ia+', label: 'Blue hypergiant',            teff: 30000, rSun: 30,     mSun: 40 },
  'Helios Alpha':       { cls: 'G2 V',     label: 'Yellow dwarf',               teff: 5780,  rSun: 1.05,   mSun: 1.05 },
  'Helios Beta':        { cls: 'K3 V',     label: 'Orange dwarf',               teff: 4780,  rSun: 0.78,   mSun: 0.78 },
  'Proxima Centauri R': { cls: 'M5.5 Ve',  label: 'Red dwarf flare star',       teff: 3050,  rSun: 0.154,  mSun: 0.12 },
  'Cronus Sol':         { cls: 'F5 V',     label: 'Yellow-white dwarf',         teff: 6550,  rSun: 1.45,   mSun: 1.35 },
  'Canopus Amber':      { cls: 'K1 V',     label: 'Orange dwarf',               teff: 5150,  rSun: 0.85,   mSun: 0.85 },
  'Cryos White Dwarf':  { cls: 'DA4',      label: 'White dwarf',                teff: 12500, rSun: 0.0092, mSun: 0.6 },
  'Vulcanus':           { cls: 'K7 Ve',    label: 'T Tauri pre-main-sequence',  teff: 4100,  rSun: 2.0,    mSun: 0.8 },
  'Aetheria Pulsar':    { cls: 'NS',       label: 'Magnetar (neutron star)',    teff: 600000, rSun: 12 / R_SUN_KM, mSun: 1.4, note: 'radius 12 km; the visible sphere is its radiation envelope' },
};

// ---- planets and moons, for the CURRENT scene geometry (radius = rendered radius) ----
// rho: bulk density (kg/m³) -> surface gravity; atm: { bar, rho0 (kg/m³), H (km), top (km), comp }; rotH: rotation period (h)
// recommendedKm: a more plausible radius for the type, which needs the scene layout changed
export const PLANET_DATA = {
  'Thalassa IV (Ocean World)':      { type: 'Ocean world',           g: 9.2, atm: { bar: 1.05, rho0: 1.25, H: 10, top: 100, comp: 'N₂/O₂' }, rotH: 31, tempK: 285 },
  'Vespera Minor (Cratered Moon)':  { type: 'Cratered moon',         rho: 3300, atm: null, rotH: 0 },
  'Hyperion VII (Ice Giant)':       { type: 'Sub-Neptune (ice)',     rho: 2000, atm: { bar: 1, rho0: 0.42, H: 40, top: 600, comp: 'H₂/He/CH₄' }, rotH: 16, recommendedKm: 24500, recommendedType: 'Ice giant', recommendedG: 11.0 },
  'Pyros I (Scorched World)':       { type: 'Scorched super-Earth',  rho: 6000, atm: { bar: 0.6, rho0: 0.9, H: 12, top: 120, comp: 'CO₂/SO₂' }, rotH: 58 },
  'Aurelia III (Golden Desert)':    { type: 'Desert super-Earth',    rho: 4200, atm: { bar: 1.4, rho0: 1.6, H: 11, top: 110, comp: 'N₂/CO₂ + dust' }, rotH: 22 },
  'Meridian Prime (Eyeball Ocean)': { type: 'Tidally locked ocean super-Earth', rho: 5000, atm: { bar: 2.0, rho0: 2.4, H: 9, top: 100, comp: 'N₂/CO₂' }, rotH: 0 },
  'Sanguine II (Rust Moon)':        { type: 'Rust moon',             rho: 3900, atm: { bar: 0.01, rho0: 0.02, H: 11, top: 80, comp: 'CO₂' }, rotH: 25 },
  'Cronus VI (Super-Jovian Giant)': { type: 'Sub-Saturn gas giant',  rho: 900, atm: { bar: 1, rho0: 0.16, H: 27, top: 1000, comp: 'H₂/He' }, rotH: 10, recommendedKm: 72000, recommendedType: 'Super-Jovian (2 MJ)', recommendedG: 47 },
  'Rhea IX (Shepherd Moon)':        { type: 'Icy shepherd moon',     rho: 1900, atm: null, rotH: 0 },
  'Titanis (Haze Moon)':            { type: 'Haze moon',             rho: 1900, atm: { bar: 1.5, rho0: 5.3, H: 20, top: 300, comp: 'N₂/CH₄ haze' }, rotH: 0 },
  'Sereth Prime (Desert World)':    { type: 'Desert super-Earth',    rho: 4000, atm: { bar: 0.8, rho0: 0.95, H: 11, top: 110, comp: 'N₂/CO₂ + silica dust' }, rotH: 27 },
  'Qadesh (Barren Satellite)':      { type: 'Barren moon',           rho: 3400, atm: null, rotH: 0 },
  'Niflheim IX (Glacial World)':    { type: 'Glacial world',         rho: 3000, atm: { bar: 0.15, rho0: 0.35, H: 7, top: 70, comp: 'N₂' }, rotH: 40 },
  'Ymir (Cryovolcanic Moon)':       { type: 'Cryovolcanic moon',     rho: 2000, atm: null, rotH: 0 },
  'Shattered Core Alpha':           { type: 'Exposed iron core fragment', rho: 7000, atm: null, rotH: 9 },
  'Xylos Anomaly (Exotic World)':   { type: 'Exotic dense-gas world', rho: 1800, atm: { bar: 1, rho0: 0.6, H: 30, top: 500, comp: 'ionised exotic gas' }, rotH: 14 },
  'Echo Station Moon':              { type: 'Thin-air moon',         rho: 3000, atm: { bar: 0.2, rho0: 0.25, H: 8, top: 60, comp: 'N₂/Ar' }, rotH: 0 },
};

const THALASSA_RADIUS_KM = 6400; // game.html renders Thalassa at THALASSA.radiusKm, not data radius × K

/** Rendered (= simulation) radius in km of a scene body. */
export function sceneRadiusKm(b) {
  return /^Thalassa/.test(b.name) ? THALASSA_RADIUS_KM : b.radius * METERS_PER_DATA_UNIT / 1000;
}

/** Player-facing values for one scene body (stars: catalogue + proxy; planets: sim values). */
export function playerFacing(b) {
  const cat = STAR_CATALOGUE[b.name];
  if (cat) {
    return {
      kind: 'STAR', name: b.name, cls: cat.cls, label: cat.label, teffK: cat.teff, radiusSun: cat.rSun, radiusKmTrue: cat.rSun * R_SUN_KM,
      luminositySun: luminosity(cat.rSun, cat.teff), massSun: cat.mSun, proxyRadiusKm: sceneRadiusKm(b),
      exclusionKm: sceneRadiusKm(b) * STAR_HAZARD_FACTOR, note: cat.note || '',
    };
  }
  const d = PLANET_DATA[b.name]; if (!d) return null;
  const rKm = sceneRadiusKm(b), g = d.g !== undefined ? d.g : gFromDensity(d.rho, rKm * 1000);
  return {
    kind: 'PLANET', name: b.name, type: d.type, radiusKm: rKm, gravity: g, gravityG: g / 9.80665,
    escapeKmS: Math.sqrt(2 * g * rKm * 1000) / 1000, atmosphere: d.atm, rotationH: d.rotH,
    recommendedKm: d.recommendedKm || null, recommendedType: d.recommendedType || null,
  };
}

/**
 * Build simulation bodies (metres, μ, SOI, atmosphere, spin) from a STAR_SYSTEMS entry.
 * Order: stars first, then planets, same order as the scene. The first star is the system primary (infinite SOI).
 */
export function buildSimBodies(sys) {
  const bodies = [];
  for (const s of sys.stars) {
    const r = sceneRadiusKm(s) * 1000, hz = r * STAR_HAZARD_FACTOR;
    bodies.push(makeBody({ name: s.name, kind: 'STAR', pos: toSim(s.pos), radius: r, hazardRadius: hz, mu: STAR_HAZARD_ACCEL * hz * hz, soi: Infinity, wellRadius: STAR_WELL_FACTOR * hz }));
  }
  const nStars = bodies.length;
  for (const p of sys.planets) {
    const f = playerFacing(p), r = f.radiusKm * 1000, d = PLANET_DATA[p.name];
    const atm = d.atm ? createAtmosphere({ rho0: d.atm.rho0, scaleHeight: d.atm.H * 1000, top: d.atm.top * 1000 }) : null;
    const spin = d.rotH ? 2 * Math.PI / (d.rotH * 3600) : 0;
    bodies.push(makeBody({ name: p.name, kind: 'PLANET', pos: toSim(p.pos), radius: r, mu: f.gravity * r * r, atmosphere: atm, spin }));
  }
  // secondary stars: Laplace SOI about the primary
  for (let i = 1; i < nStars; i++) bodies[i].soi = soiRadius(dist(bodies[i], bodies[0]), bodies[i].mu, bodies[0].mu);
  // planets: SOI about the strongest star first; a body inside a bigger planet's SOI becomes its moon
  for (let i = nStars; i < bodies.length; i++) {
    const b = bodies[i]; let best = 0, bestA = 0;
    for (let s = 0; s < nStars; s++) { const a = bodies[s].mu / dist2(b, bodies[s]); if (a > bestA) { bestA = a; best = s; } }
    b.parent = best; b.soi = soiRadius(dist(b, bodies[best]), b.mu, bodies[best].mu);
  }
  for (let i = nStars; i < bodies.length; i++) {
    const b = bodies[i];
    for (let j = nStars; j < bodies.length; j++) {
      const o = bodies[j];
      if (j !== i && o.mu > b.mu && dist(b, o) < o.soi && (b.parent < nStars || o.mu > bodies[b.parent].mu)) b.parent = j;
    }
    if (b.parent >= nStars) b.soi = soiRadius(dist(b, bodies[b.parent]), b.mu, bodies[b.parent].mu);
    b.soi = Math.max(b.soi, 2.5 * b.radius);
    b.wellRadius = b.soi; // a planet's or moon's pull ends with its sphere of influence
  }
  // a star's well stops short of every planet's sphere of influence (Helios: Aurelia III sits 63,000 km past its edge)
  for (let s = 0; s < nStars; s++) {
    const st = bodies[s];
    for (let i = nStars; i < bodies.length; i++) st.wellRadius = Math.min(st.wellRadius, dist(st, bodies[i]) - bodies[i].soi);
    st.wellRadius = Math.max(st.wellRadius, 1.25 * st.hazardRadius);
  }
  return bodies;
}

const toSim = (p) => ({ x: p[0] * METERS_PER_DATA_UNIT, y: p[1] * METERS_PER_DATA_UNIT, z: p[2] * METERS_PER_DATA_UNIT });
const dist2 = (a, b) => (a.pos.x - b.pos.x) ** 2 + (a.pos.y - b.pos.y) ** 2 + (a.pos.z - b.pos.z) ** 2;
const dist = (a, b) => Math.sqrt(dist2(a, b));

/** Simulation metres -> render units relative to a floating origin (also metres). Allocation-free. */
export function simToRender(out, simPos, originSim) {
  out.x = (simPos.x - originSim.x) / METERS_PER_RENDER_UNIT;
  out.y = (simPos.y - originSim.y) / METERS_PER_RENDER_UNIT;
  out.z = (simPos.z - originSim.z) / METERS_PER_RENDER_UNIT;
  return out;
}
