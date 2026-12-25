// Six ship classes with physical parameters in SI units (kg, m, N, N·m, s).
// Design intent is written as accelerations at the reference mass (dry + full fuel, no cargo);
// thrust and torque are derived from it once, so cargo, fuel burn and modules change handling
// through F = m·a and τ = I·α exactly like real mass would.
//
// Body frame: +x right, +y up, -z forward. dims = [width (x), height (y), length (z)].
// Angular arrays are [pitch (about x), yaw (about y), roll (about z)].

export const G0 = 9.80665;

const RAW = {
  WRAITH: {
    name: 'WRAITH', role: 'Agile interceptor',
    dryKg: 32000, fuelKg: 4000, cargoCapKg: 4000, dims: [11, 3.2, 14],
    accel: { main: 70, retro: 40, lateral: 30, up: 32, down: 22 }, // m/s² at reference mass
    angAccel: [3.5, 3.0, 5.0], maxRate: [1.6, 1.3, 2.6],          // rad/s², rad/s (FA-on limits)
    boostMult: 1.7, boostHeatPerSec: 14, heatDissipation: 9, entryHeatK: 1.15,
    exhaustVel: 450e3, hull: 70, sensorRangeM: 25e3, signature: 0.8,
    localMaxSpeed: 430, boostMaxSpeed: 600, lateralMaxSpeed: 120, faTau: 0.35, faRotTau: 0.12,
    cruise: { spoolS: 4, maxSpeed: 3.0e6, fuelPerSecPer100t: 2.0, alignTolRad: 0.05 },
    gear: { legs: 3, legLength: 1.6, travel: 0.5, ratedVs: 3.5 },
  },
  PHANTOM: {
    name: 'PHANTOM', role: 'Stealth precision strike',
    dryKg: 40000, fuelKg: 5000, cargoCapKg: 6000, dims: [13, 2.2, 15],
    accel: { main: 55, retro: 45, lateral: 38, up: 34, down: 28 },
    angAccel: [2.6, 2.4, 3.2], maxRate: [1.2, 1.1, 1.8],
    boostMult: 1.5, boostHeatPerSec: 10, heatDissipation: 12, entryHeatK: 1.0,
    exhaustVel: 480e3, hull: 90, sensorRangeM: 35e3, signature: 0.3,
    localMaxSpeed: 380, boostMaxSpeed: 520, lateralMaxSpeed: 140, faTau: 0.22, faRotTau: 0.08,
    cruise: { spoolS: 5, maxSpeed: 2.6e6, fuelPerSecPer100t: 1.8, alignTolRad: 0.035 },
    gear: { legs: 3, legLength: 1.8, travel: 0.6, ratedVs: 3.5 },
  },
  NOVA: {
    name: 'NOVA', role: 'Balanced explorer',
    dryKg: 58000, fuelKg: 8000, cargoCapKg: 16000, dims: [14, 4, 18],
    accel: { main: 45, retro: 32, lateral: 22, up: 24, down: 16 },
    angAccel: [1.8, 1.6, 2.4], maxRate: [1.0, 0.9, 1.5],
    boostMult: 1.6, boostHeatPerSec: 9, heatDissipation: 9, entryHeatK: 0.9,
    exhaustVel: 520e3, hull: 130, sensorRangeM: 40e3, signature: 1.0,
    localMaxSpeed: 360, boostMaxSpeed: 500, lateralMaxSpeed: 100, faTau: 0.4, faRotTau: 0.15,
    cruise: { spoolS: 5.5, maxSpeed: 2.8e6, fuelPerSecPer100t: 1.6, alignTolRad: 0.05 },
    gear: { legs: 4, legLength: 2.0, travel: 0.7, ratedVs: 4.0 },
  },
  TITAN: {
    name: 'TITAN', role: 'Heavy hauler',
    dryKg: 170000, fuelKg: 24000, cargoCapKg: 70000, dims: [20, 10, 42],
    accel: { main: 26, retro: 20, lateral: 10, up: 16, down: 8 },
    angAccel: [0.45, 0.40, 0.6], maxRate: [0.45, 0.4, 0.6],
    boostMult: 1.4, boostHeatPerSec: 8, heatDissipation: 10, entryHeatK: 0.6,
    exhaustVel: 420e3, hull: 360, sensorRangeM: 45e3, signature: 1.8,
    localMaxSpeed: 260, boostMaxSpeed: 340, lateralMaxSpeed: 50, faTau: 0.8, faRotTau: 0.35,
    cruise: { spoolS: 9, maxSpeed: 2.0e6, fuelPerSecPer100t: 2.2, alignTolRad: 0.06 },
    gear: { legs: 6, legLength: 4.1, travel: 1.0, ratedVs: 3.0 },
  },
  SPECTRE: {
    name: 'SPECTRE', role: 'Experimental high performance',
    dryKg: 36000, fuelKg: 5000, cargoCapKg: 3000, dims: [9, 9, 22],
    accel: { main: 90, retro: 40, lateral: 26, up: 30, down: 20 },
    angAccel: [2.6, 2.2, 4.0], maxRate: [1.3, 1.0, 2.2],
    boostMult: 2.3, boostHeatPerSec: 26, heatDissipation: 7, entryHeatK: 1.3,
    exhaustVel: 400e3, hull: 75, sensorRangeM: 30e3, signature: 1.2,
    localMaxSpeed: 470, boostMaxSpeed: 600, lateralMaxSpeed: 110, faTau: 0.3, faRotTau: 0.12,
    cruise: { spoolS: 2.5, maxSpeed: 3.6e6, fuelPerSecPer100t: 2.6, alignTolRad: 0.05 },
    gear: { legs: 3, legLength: 4.45, travel: 0.45, ratedVs: 3.0 },
  },
  VOYAGER: {
    name: 'VOYAGER', role: 'Long-range efficient explorer',
    dryKg: 75000, fuelKg: 20000, cargoCapKg: 30000, dims: [26, 5, 24],
    accel: { main: 36, retro: 28, lateral: 18, up: 22, down: 14 },
    angAccel: [1.2, 1.0, 1.6], maxRate: [0.8, 0.7, 1.2],
    boostMult: 1.4, boostHeatPerSec: 9, heatDissipation: 11, entryHeatK: 0.85,
    exhaustVel: 900e3, hull: 150, sensorRangeM: 90e3, signature: 1.1,
    localMaxSpeed: 320, boostMaxSpeed: 440, lateralMaxSpeed: 80, faTau: 0.5, faRotTau: 0.2,
    cruise: { spoolS: 7, maxSpeed: 3.4e6, fuelPerSecPer100t: 0.8, alignTolRad: 0.05 },
    gear: { legs: 4, legLength: 2.4, travel: 0.8, ratedVs: 3.5 },
  },
};

// Optional modules: additive mass and multiplicative / additive effects.
export const MODULES = {
  armor_plating:   { massKg: 6000, hullAdd: 0.35 },          // +35 % hull
  aux_fuel_tank:   { massKg: 1500, fuelCapMul: 1.5 },         // dry mass of the tank; fuel itself is extra
  cargo_rack:      { massKg: 3000, cargoCapMul: 1.6 },
  thruster_tuning: { massKg: 800, thrustMul: 1.1, heatMul: 1.15 },
  heat_sink:       { massKg: 1200, dissipationMul: 1.4 },
  sensor_suite:    { massKg: 900, sensorMul: 1.6, signatureMul: 1.1 },
  stealth_coating: { massKg: 400, signatureMul: 0.7, dissipationMul: 0.85 },
};

export const CLASS_IDS = Object.keys(RAW);

// Box inertia about the centre: I = m/12 · (b² + c²). Cargo/fuel sit in a smaller central volume.
function boxInertia(out, m, w, h, l) {
  out[0] = m / 12 * (h * h + l * l); // pitch, about x
  out[1] = m / 12 * (w * w + l * l); // yaw, about y
  out[2] = m / 12 * (w * w + h * h); // roll, about z
  return out;
}

function gearLayout(cls) {
  const [w, h, l] = cls.dims, n = cls.gear.legs, y = -h * 0.5, legs = [];
  if (n === 3) {
    legs.push({ x: 0, y, z: -l * 0.32 }, { x: -w * 0.3, y, z: l * 0.28 }, { x: w * 0.3, y, z: l * 0.28 });
  } else if (n === 6) {
    for (const z of [-0.32, 0, 0.32]) legs.push({ x: -w * 0.32, y, z: l * z }, { x: w * 0.32, y, z: l * z });
  } else {
    legs.push({ x: -w * 0.3, y, z: -l * 0.3 }, { x: w * 0.3, y, z: -l * 0.3 }, { x: -w * 0.3, y, z: l * 0.3 }, { x: w * 0.3, y, z: l * 0.3 });
  }
  return legs;
}

// Fixed per-class parameters (thrust in N, torque in N·m) computed once from the design table.
export const SHIP_CLASSES = {};
for (const id of CLASS_IDS) {
  const c = RAW[id], refMass = c.dryKg + c.fuelKg, [w, h, l] = c.dims;
  const Idry = boxInertia([0, 0, 0], c.dryKg, w, h, l);
  // gear: static compression of 35 % of travel at 1 g with the reference mass; ζ ≈ 0.7 per leg
  const n = c.gear.legs, k = refMass * G0 / (n * 0.35 * c.gear.travel), cd = 2 * 0.7 * Math.sqrt(k * refMass / n);
  SHIP_CLASSES[id] = Object.freeze({
    id, name: c.name, role: c.role,
    dryKg: c.dryKg, fuelCapKg: c.fuelKg, cargoCapKg: c.cargoCapKg, refMassKg: refMass, dims: c.dims.slice(),
    thrustN: { main: c.accel.main * refMass, retro: c.accel.retro * refMass, lateral: c.accel.lateral * refMass, up: c.accel.up * refMass, down: c.accel.down * refMass },
    inertiaDry: Idry,
    rcsTorque: [Idry[0] * c.angAccel[0], Idry[1] * c.angAccel[1], Idry[2] * c.angAccel[2]],
    maxRate: c.maxRate.slice(),
    boostMult: c.boostMult, boostHeatPerSec: c.boostHeatPerSec, heatDissipation: c.heatDissipation, entryHeatK: c.entryHeatK,
    exhaustVel: c.exhaustVel, hull: c.hull, sensorRangeM: c.sensorRangeM, signature: c.signature,
    localMaxSpeed: c.localMaxSpeed, boostMaxSpeed: c.boostMaxSpeed, lateralMaxSpeed: c.lateralMaxSpeed,
    faTau: c.faTau, faRotTau: c.faRotTau,
    cruise: Object.freeze({ ...c.cruise }),
    // drag area per body axis, Cd·A [x side, y top, z frontal] in m²
    cdA: [1.0 * h * l, 1.2 * w * l, 0.3 * w * h],
    noseRadius: Math.max(0.5, h * 0.25),
    collisionRadius: 0.5 * Math.sqrt(w * w + h * h + l * l) * 0.75,
    gear: Object.freeze({ ...c.gear, stiffness: k, damping: cd, ratedMassKg: refMass, legs: gearLayout(c) }),
  });
}

/**
 * Derived parameters for a class with a loadout. Not for the hot path (allocates); call when the
 * loadout changes. `cargoKg` is clamped to capacity; `fuelKg` defaults to a full tank.
 */
export function withLoadout(classId, { cargoKg = 0, modules = [], fuelKg } = {}) {
  const c = SHIP_CLASSES[classId];
  if (!c) throw new Error('unknown ship class ' + classId);
  let modMass = 0, hullMul = 1, fuelCapMul = 1, cargoCapMul = 1, thrustMul = 1, heatMul = 1, dissMul = 1, sensorMul = 1, sigMul = 1;
  for (const mId of modules) {
    const m = MODULES[mId]; if (!m) throw new Error('unknown module ' + mId);
    modMass += m.massKg || 0; hullMul += m.hullAdd || 0;
    fuelCapMul *= m.fuelCapMul || 1; cargoCapMul *= m.cargoCapMul || 1; thrustMul *= m.thrustMul || 1;
    heatMul *= m.heatMul || 1; dissMul *= m.dissipationMul || 1; sensorMul *= m.sensorMul || 1; sigMul *= m.signatureMul || 1;
  }
  const fuelCapKg = c.fuelCapKg * fuelCapMul, cargoCapKg = c.cargoCapKg * cargoCapMul;
  const cargo = Math.max(0, Math.min(cargoKg, cargoCapKg));
  const fuel = Math.max(0, Math.min(fuelKg === undefined ? fuelCapKg : fuelKg, fuelCapKg));
  const dryKg = c.dryKg + modMass;
  const thrustN = {};
  for (const k of Object.keys(c.thrustN)) thrustN[k] = c.thrustN[k] * thrustMul;
  const p = {
    classId, cls: c, dryKg, fuelKg: fuel, fuelCapKg, cargoKg: cargo, cargoCapKg, cargoClamped: cargo !== cargoKg,
    thrustN, rcsTorque: c.rcsTorque.slice(),
    boostMult: c.boostMult, boostHeatPerSec: c.boostHeatPerSec * heatMul, heatDissipation: c.heatDissipation * dissMul,
    exhaustVel: c.exhaustVel, hull: c.hull * hullMul, sensorRangeM: c.sensorRangeM * sensorMul, signature: c.signature * sigMul,
    maxRate: c.maxRate, localMaxSpeed: c.localMaxSpeed, boostMaxSpeed: c.boostMaxSpeed, lateralMaxSpeed: c.lateralMaxSpeed,
    faTau: c.faTau, faRotTau: c.faRotTau, cruise: c.cruise, cdA: c.cdA, noseRadius: c.noseRadius,
    collisionRadius: c.collisionRadius, entryHeatK: c.entryHeatK, gear: c.gear, modules: modules.slice(),
    inertiaDry: [0, 0, 0], inertia: [0, 0, 0], massKg: 0,
  };
  const [w, h, l] = c.dims;
  boxInertia(p.inertiaDry, dryKg, w, h, l);
  updateMass(p, fuel);
  return p;
}

/** Recompute total mass and inertia after fuel burn (allocation-free). */
export function updateMass(p, fuelKg) {
  p.fuelKg = fuelKg;
  const d = p.cls.dims, bw = d[0] * 0.35, bh = d[1] * 0.6, bl = d[2] * 0.4; // cargo bay / tanks: a central box (no destructuring: hot path)
  const mv = fuelKg + p.cargoKg;
  p.massKg = p.dryKg + mv;
  p.inertia[0] = p.inertiaDry[0] + mv / 12 * (bh * bh + bl * bl);
  p.inertia[1] = p.inertiaDry[1] + mv / 12 * (bw * bw + bl * bl);
  p.inertia[2] = p.inertiaDry[2] + mv / 12 * (bw * bw + bh * bh);
  return p;
}

/** Handy derived numbers for UI / tests (allocates; not for the hot path). */
export function performance(p, gravity = G0) {
  const m = p.massKg;
  return {
    massKg: m,
    accelMain: p.thrustN.main / m, accelRetro: p.thrustN.retro / m, accelLateral: p.thrustN.lateral / m,
    accelUp: p.thrustN.up / m, accelDown: p.thrustN.down / m,
    angAccel: [p.rcsTorque[0] / p.inertia[0], p.rcsTorque[1] / p.inertia[1], p.rcsTorque[2] / p.inertia[2]],
    hoverTWR: p.thrustN.up / (m * gravity),
    deltaV: p.exhaustVel * Math.log(m / (m - p.fuelKg)),
    brakingDistance: (v) => v * v / (2 * p.thrustN.retro / m),
  };
}
