// Atmosphere: exponential density, anisotropic quadratic drag, aerodynamic weathervane torque,
// Sutton–Graves stagnation heating and a wind-field hook. All SI.
import { v3 } from './vec.js';

/**
 * @param o.rho0 sea-level density (kg/m³), o.scaleHeight (m), o.top (m, density forced to 0 above, smoothly)
 * @param o.wind optional fn(out, relPos, t) writing the wind velocity (m/s, world) at a position relative to the body centre
 */
export function createAtmosphere({ rho0 = 1.225, scaleHeight = 8500, top = 100e3, wind = null, temperatureK = 288 } = {}) {
  return { rho0, scaleHeight, top, wind, temperatureK };
}

/** Density at altitude h (m). Tapers to exactly 0 over the last 10 % below `top`. */
export function density(atm, h) {
  if (!atm || h >= atm.top) return 0;
  const hh = h < 0 ? 0 : h, rho = atm.rho0 * Math.exp(-hh / atm.scaleHeight), t0 = atm.top * 0.9;
  return hh > t0 ? rho * (atm.top - hh) / (atm.top - t0) : rho;
}

/** Wind (world m/s) at relPos; zero if the atmosphere has no wind field. */
export function windAt(out, atm, relPos, t) {
  if (atm && atm.wind) return atm.wind(out, relPos, t);
  out.x = out.y = out.z = 0; return out;
}

/**
 * Drag in the BODY frame from the air-relative velocity vAirBody (ship velocity minus air velocity, body axes).
 * F_i = −½ ρ |v| v_i CdA_i, i.e. quadratic drag with a different area per axis.
 */
export function dragBody(out, vAirBody, rho, cdA) {
  const s = Math.sqrt(vAirBody.x * vAirBody.x + vAirBody.y * vAirBody.y + vAirBody.z * vAirBody.z), k = -0.5 * rho * s;
  out.x = k * vAirBody.x * cdA[0]; out.y = k * vAirBody.y * cdA[1]; out.z = k * vAirBody.z * cdA[2];
  return out;
}

/**
 * Aerodynamic torque (BODY frame): a weathervane term that turns the nose (−z) into the airflow, plus rate damping.
 * Both scale with dynamic pressure q = ½ρv², so handling stiffens low and fast and vanishes in vacuum.
 */
export function aeroTorqueBody(out, vAirBody, wBody, rho, refArea, refLength, stability = 0.02, rateDamping = 0.05) {
  const s2 = vAirBody.x * vAirBody.x + vAirBody.y * vAirBody.y + vAirBody.z * vAirBody.z;
  if (rho <= 0 || s2 < 1e-6) { out.x = out.y = out.z = 0; return out; }
  const s = Math.sqrt(s2), q = 0.5 * rho * s2, kS = q * refArea * refLength * stability;
  const ux = vAirBody.x / s, uy = vAirBody.y / s, uz = vAirBody.z / s;
  // axis = f × u with f = (0,0,−1): (0·uz − (−1)·uy, (−1)·ux − 0·uz, 0) = (uy, −ux, 0)
  const kD = q * refArea * refLength * refLength * rateDamping / s;
  out.x = kS * uy - kD * wBody.x; out.y = -kS * ux - kD * wBody.y; out.z = -kD * wBody.z;
  return out;
}

/** Sutton–Graves convective stagnation heat flux (W/m²): q = k·√(ρ/r_n)·v³. */
export const SUTTON_GRAVES_K = 1.7415e-4;
export function heatFlux(rho, speed, noseRadius) {
  if (rho <= 0) return 0;
  return SUTTON_GRAVES_K * Math.sqrt(rho / noseRadius) * speed * speed * speed;
}

/** Dynamic pressure (Pa). */
export const dynamicPressure = (rho, speed) => 0.5 * rho * speed * speed;

// Example wind field: a steady zonal jet that strengthens with altitude, plus slow gusts.
export function makeZonalWind(peakSpeed = 40, peakAltitude = 12e3, radius = 6.4e6) {
  const tmp = v3();
  return function wind(out, rel, t) {
    const r = Math.sqrt(rel.x * rel.x + rel.y * rel.y + rel.z * rel.z) || 1, h = r - radius;
    const k = Math.max(0, h / peakAltitude) * Math.exp(1 - Math.max(0, h / peakAltitude)) * peakSpeed * (1 + 0.15 * Math.sin(t * 0.37));
    tmp.x = -rel.z; tmp.y = 0; tmp.z = rel.x; // eastward about +y
    const l = Math.sqrt(tmp.x * tmp.x + tmp.z * tmp.z) || 1;
    out.x = tmp.x / l * k; out.y = 0; out.z = tmp.z / l * k;
    return out;
  };
}
