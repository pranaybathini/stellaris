// Pure number formatting for HUD readouts (SI, metric). No DOM, no imports.
// Every formatter rounds first and picks the unit from the rounded value, so 9 999.7 m reads "10.00 km", never
// "10,000 m"; no formatter ever prints a negative zero.

const finite = (x) => typeof x === 'number' && Number.isFinite(x);
const MINUS = '\u2212';
const commas = (s) => s.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
/** Fixed-point string of |x| with thousands separators (integer part only). */
function fixed(x, d) {
  const s = Math.abs(x).toFixed(d);
  const dot = s.indexOf('.');
  return dot < 0 ? commas(s) : commas(s.slice(0, dot)) + s.slice(dot);
}
/** Sign prefix for a value that will print with `d` decimals: none when it rounds to zero. */
const neg = (x, d) => (x < 0 && Number(Math.abs(x).toFixed(d)) !== 0 ? MINUS : '');

export const AU = 1.495978707e11;
export const C_LIGHT = 299792458;

/** Metres -> [value, unit]: m below 10 km, km below 10 000 km, Mm below 0.1 AU, then AU. */
export function fmtDistance(m) {
  if (!finite(m)) return ['---', ''];
  const a = Math.abs(m);
  if (a < 9999.5) return [neg(m, 0) + fixed(a, 0), 'm'];
  if (a < 9.9995e6) {
    const km = a / 1000, d = km < 99.995 ? 2 : km < 999.95 ? 1 : 0;
    return [neg(m, d) + fixed(km, d), 'km'];
  }
  if (a < 0.1 * AU) { const mm = a / 1e6, d = mm < 999.95 ? 1 : 0; return [neg(m, d) + fixed(mm, d), 'Mm']; }
  const au = a / AU, d = au < 9.995 ? 2 : au < 99.95 ? 1 : 0;
  return [neg(m, d) + fixed(au, d), 'AU'];
}

/** m/s -> [value, unit]: one decimal below 100 m/s, km/s from 10 km/s, multiples of c from 0.01 c. */
export function fmtSpeed(v) {
  if (!finite(v)) return ['---', 'm/s'];
  const a = Math.abs(v);
  if (a < 99.95) return [neg(v, 1) + fixed(a, 1), 'm/s'];
  if (a < 9999.5) return [neg(v, 0) + fixed(a, 0), 'm/s'];
  if (a < 0.01 * C_LIGHT) { const k = a / 1000, d = k < 99.995 ? 2 : k < 999.95 ? 1 : 0; return [neg(v, d) + fixed(k, d), 'km/s']; }
  const c = a / C_LIGHT, d = c < 9.995 ? 2 : c < 99.95 ? 1 : 0;
  return [neg(v, d) + fixed(c, d), 'c'];
}

/** Signed rate (vertical or closing speed) -> [text, unit], scaled like fmtSpeed, with an explicit + or minus sign. */
export function fmtRate(v) {
  if (!finite(v)) return ['--', 'm/s'];
  const [s, u] = fmtSpeed(Math.abs(v));
  const zero = /^[0.,]+$/.test(s);
  return [(zero ? '' : v > 0 ? '+' : MINUS) + s, u];
}

/** Signed number with an explicit sign, for small vertical and lateral rates. */
export function fmtSigned(v, digits = 1) {
  if (!finite(v)) return '---';
  const s = Math.abs(v).toFixed(digits);
  if (Number(s) === 0) return s;
  return (v > 0 ? '+' : MINUS) + s;
}

/** Longest time worth printing; anything beyond reads "--" (an ETA of days is not an ETA). */
export const MAX_TIME_S = 99 * 3600;

/** Seconds -> "4.2 s", "1:05", "1 h 05 m"; "--" when negative, unknown or beyond 99 h. */
export function fmtTime(t) {
  if (!finite(t) || t < 0 || t > MAX_TIME_S) return '--';
  if (t < 9.95) return t.toFixed(1) + ' s';
  if (t < 59.5) return Math.round(t) + ' s';
  const r = Math.round(t);
  if (r < 3600) { const m = Math.floor(r / 60), s = r % 60; return m + ':' + String(s).padStart(2, '0'); }
  const h = Math.floor(r / 3600), m = Math.floor((r % 3600) / 60);
  return h + ' h ' + String(m).padStart(2, '0') + ' m';
}

export const fmtPct = (f) => (finite(f) ? Math.round(f * 100) + '%' : '--');
export const fmtHeading = (deg) => (finite(deg) ? String(((Math.round(deg) % 360) + 360) % 360).padStart(3, '0') : '---');
export function fmtAngle(deg) {
  if (!finite(deg)) return '---';
  const r = Math.round(deg);
  return (r < 0 ? MINUS : '+') + String(Math.abs(r)).padStart(2, '0') + '\u00B0';
}

/** Altitude above which ALT, V/S and pitch mean nothing to a pilot (50 000 km): the HUD shows "--" instead. */
export const FAR_ALTITUDE_M = 5e7;
