// Canvas instruments for the flight HUD: boresight, heading tape, projected velocity/target markers, edge carets.
// Every function takes the 2D context and CSS-pixel coordinates; colours come from the CSS design tokens.
import { THREE } from '../engine/three.js';
import { fmtDistance, fmtHeading, fmtAngle } from './hud-format.js';

export const pal = { nav: '#62D2E3', text: '#E6EBEF', text2: '#A3AEB9', text3: '#6B7885', safe: '#57D18A', caution: '#F2B544', danger: '#FF6A5C', mono: "'Geist Mono', ui-monospace, monospace" };

/** Re-read the colour tokens (after a colour-blind mode change). */
export function readPalette() {
  try {
    const cs = getComputedStyle(document.documentElement), g = (n, f) => (cs.getPropertyValue(n).trim() || f);
    pal.nav = g('--ui-nav', pal.nav); pal.text = g('--ui-text', pal.text); pal.text2 = g('--ui-text-2', pal.text2); pal.text3 = g('--ui-text-3', pal.text3);
    pal.safe = g('--ui-safe', pal.safe); pal.caution = g('--ui-caution', pal.caution); pal.danger = g('--ui-danger', pal.danger);
  } catch (e) { /* keep defaults */ }
}

const font = (px, w = 400) => `${w} ${px}px ${pal.mono}`;
function halo(ctx) { ctx.shadowColor = 'rgba(0,0,0,0.85)'; ctx.shadowBlur = 2; }

/** Boresight: a small cross with an open centre, showing where the nose points. */
export function drawBoresight(ctx, cx, cy, s) {
  ctx.save(); halo(ctx);
  ctx.strokeStyle = pal.text; ctx.globalAlpha = 0.7; ctx.lineWidth = 1.25;
  const a = 6 * s, b = 16 * s;
  ctx.beginPath();
  ctx.moveTo(cx - b, cy); ctx.lineTo(cx - a, cy); ctx.moveTo(cx + a, cy); ctx.lineTo(cx + b, cy);
  ctx.moveTo(cx, cy + a); ctx.lineTo(cx, cy + b * 0.6);
  ctx.stroke();
  ctx.restore();
}

/** Heading tape centred at (cx, y): ticks every 5 deg, labels every 30, a caret at the current heading, pitch beneath. */
export function drawHeadingTape(ctx, cx, y, heading, pitch, s, width = 300) {
  if (!Number.isFinite(heading)) return;
  const half = width * s / 2, pxPerDeg = (width * s) / 90; // shows +/-45 deg
  ctx.save(); halo(ctx);
  ctx.beginPath(); ctx.rect(cx - half, y - 2, half * 2, 34 * s); ctx.clip();
  ctx.strokeStyle = pal.text2; ctx.fillStyle = pal.text2; ctx.lineWidth = 1; ctx.textAlign = 'center'; ctx.font = font(10 * s);
  const start = Math.floor((heading - 50) / 5) * 5;
  for (let d = start; d <= heading + 50; d += 5) {
    const x = cx + (d - heading) * pxPerDeg, major = d % 30 === 0;
    const edge = 1 - Math.min(1, Math.abs(x - cx) / half); // fade toward the ends
    ctx.globalAlpha = 0.25 + 0.75 * edge;
    ctx.beginPath(); ctx.moveTo(x, y + 14 * s); ctx.lineTo(x, y + (major ? 6 : 10) * s); ctx.stroke();
    if (major && Math.abs(d - heading) > 7) ctx.fillText(fmtHeading(d), x, y + 26 * s); // the readout covers the centre
  }
  ctx.restore();
  ctx.save(); halo(ctx);
  ctx.fillStyle = pal.text; ctx.strokeStyle = pal.text; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(cx, y + 15 * s); ctx.lineTo(cx - 4 * s, y + 21 * s); ctx.lineTo(cx + 4 * s, y + 21 * s); ctx.closePath(); ctx.fill();
  ctx.textAlign = 'center'; ctx.font = font(12 * s, 500);
  ctx.fillText(fmtHeading(heading) + '\u00B0', cx, y + 4 * s);
  if (Number.isFinite(pitch)) { ctx.font = font(10 * s); ctx.fillStyle = pal.text2; ctx.fillText('PITCH ' + fmtAngle(pitch), cx, y + 42 * s); }
  ctx.restore();
}

const _v = new THREE.Vector3();
/**
 * Project a world-space direction (unit vector, render axes) through the camera.
 * Returns { x, y, on } where `on` is false when the point is behind the camera or off screen (x, y then sit on the
 * screen edge, inset by `inset`, in the direction of the point) and `ang` is the caret angle.
 */
export function projectDir(camera, dir, w, h, inset = 40) {
  const p = camera.position;
  return projectPoint(camera, p.x + dir[0] * 1000, p.y + dir[1] * 1000, p.z + dir[2] * 1000, w, h, inset);
}

export function projectPoint(camera, x, y, z, w, h, inset = 40) {
  _v.set(x, y, z).applyMatrix4(camera.viewMatrix);
  const vx = _v.x, vy = _v.y, behind = _v.z >= -1e-6;
  if (!behind) {
    _v.applyMatrix4(camera.projectionMatrix);
    const sx = (_v.x * 0.5 + 0.5) * w, sy = (-_v.y * 0.5 + 0.5) * h;
    if (sx >= inset && sx <= w - inset && sy >= inset && sy <= h - inset) return { x: sx, y: sy, on: true, ang: 0 };
  }
  // Off screen: walk from the centre toward the point's view-space direction until the inset rectangle.
  let dx = vx, dy = -vy;
  if (Math.hypot(dx, dy) < 1e-9) { dx = 0; dy = 1; }
  const ang = Math.atan2(dy, dx), hw = w / 2 - inset, hh = h / 2 - inset;
  const k = Math.min(hw / Math.max(1e-9, Math.abs(Math.cos(ang))), hh / Math.max(1e-9, Math.abs(Math.sin(ang))));
  return { x: w / 2 + Math.cos(ang) * k, y: h / 2 + Math.sin(ang) * k, on: false, ang };
}

/** Flight-path marker (prograde): circle with three ticks. */
export function drawPrograde(ctx, x, y, s) {
  ctx.save(); halo(ctx); ctx.strokeStyle = pal.nav; ctx.lineWidth = 1.5;
  const r = 7 * s;
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.moveTo(x - r, y); ctx.lineTo(x - r * 2, y); ctx.moveTo(x + r, y); ctx.lineTo(x + r * 2, y); ctx.moveTo(x, y - r); ctx.lineTo(x, y - r * 1.9);
  ctx.stroke(); ctx.restore();
}

/** Retrograde: circle with an X, dimmer than prograde so the two never read alike. */
export function drawRetrograde(ctx, x, y, s) {
  ctx.save(); halo(ctx); ctx.strokeStyle = pal.nav; ctx.globalAlpha = 0.75; ctx.lineWidth = 1.25;
  const r = 7 * s, d = r * 0.7;
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.moveTo(x - d, y - d); ctx.lineTo(x + d, y + d); ctx.moveTo(x + d, y - d); ctx.lineTo(x - d, y + d);
  ctx.moveTo(x, y + r); ctx.lineTo(x, y + r * 1.9);
  ctx.stroke(); ctx.restore();
}

/** Target: corner brackets with name and distance. side: 'right' (default), 'left', 'above' or 'none' (brackets only). */
export function drawTarget(ctx, x, y, s, name, distanceM, side = 'right') {
  ctx.save(); halo(ctx); ctx.strokeStyle = pal.nav; ctx.lineWidth = 1.25;
  const r = 14 * s, c = 5 * s;
  ctx.beginPath();
  for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    ctx.moveTo(x + sx * r, y + sy * (r - c)); ctx.lineTo(x + sx * r, y + sy * r); ctx.lineTo(x + sx * (r - c), y + sy * r);
  }
  ctx.stroke();
  if (side !== 'none') {
    const [v, u] = fmtDistance(distanceM);
    let tx = x + r + 6 * s, ty = y - 2 * s;
    if (side === 'left') { tx = x - r - 6 * s; ctx.textAlign = 'right'; }
    else if (side === 'above') { tx = x; ty = y - r - 18 * s; ctx.textAlign = 'center'; }
    else ctx.textAlign = 'left';
    ctx.fillStyle = pal.text; ctx.font = font(11 * s, 500);
    ctx.fillText(name || 'TARGET', tx, ty);
    ctx.fillStyle = pal.nav; ctx.font = font(11 * s);
    ctx.fillText(v + ' ' + u, tx, ty + 13 * s);
  }
  ctx.restore();
}

/** Edge caret pointing off screen toward a marker, with an optional short label. */
export function drawEdgeCaret(ctx, p, s, label, colour = pal.nav) {
  ctx.save(); halo(ctx); ctx.translate(p.x, p.y); ctx.rotate(p.ang);
  ctx.fillStyle = colour; ctx.beginPath(); ctx.moveTo(9 * s, 0); ctx.lineTo(-3 * s, -6 * s); ctx.lineTo(-3 * s, 6 * s); ctx.closePath(); ctx.fill();
  ctx.restore();
  if (label) {
    ctx.save(); halo(ctx); ctx.fillStyle = colour; ctx.font = font(10 * s, 500);
    const right = Math.cos(p.ang) > 0.3;
    ctx.textAlign = right ? 'right' : 'left';
    ctx.fillText(label, p.x + (right ? -14 : 14) * s, p.y + (Math.sin(p.ang) > 0.5 ? -10 : 14) * s);
    ctx.restore();
  }
}

/** Celestial body marker: four corner ticks, then name and distance unless name is null. */
export function drawBodyMarker(ctx, x, y, s, name, km, star) {
  ctx.save(); halo(ctx);
  ctx.strokeStyle = star ? pal.text2 : pal.nav; ctx.globalAlpha = 0.7; ctx.lineWidth = 1;
  const r = 10 * s, c = 4 * s;
  ctx.beginPath();
  for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    ctx.moveTo(x + sx * r, y + sy * (r - c)); ctx.lineTo(x + sx * r, y + sy * r); ctx.lineTo(x + sx * (r - c), y + sy * r);
  }
  ctx.stroke(); ctx.globalAlpha = 1;
  if (name) { // null name: ticks only (the label would collide with a readout or another label)
    ctx.font = font(10 * s); ctx.textAlign = 'left';
    ctx.fillStyle = pal.text; ctx.fillText(name, x + r + 5 * s, y - 2 * s);
    if (km) { ctx.fillStyle = pal.text2; ctx.fillText(km, x + r + 5 * s, y + 10 * s); }
  }
  ctx.restore();
}
