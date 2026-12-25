// HUD layer: anomaly bearings for discoveries with a signal, and the scan reticle while one is being scanned.
// Drawn on the HUD canvas through hooks.hud, in the HUD's own colours (read from the game.css tokens).

const COL = { nav: '#62D2E3', text: '#E6EBEF', dim: '#A3AEB9', safe: '#57D18A', caution: '#F2B544' };
let palT = -1;
function palette(t) {
  if (palT >= 0 && t - palT < 5) return;
  palT = t;
  try {
    const cs = getComputedStyle(document.documentElement), g = (n, f) => cs.getPropertyValue(n).trim() || f;
    COL.nav = g('--ui-nav', COL.nav); COL.text = g('--ui-text', COL.text); COL.dim = g('--ui-text-2', COL.dim); COL.safe = g('--ui-safe', COL.safe); COL.caution = g('--ui-caution', COL.caution);
  } catch { /* defaults */ }
}

/** Project a sim point (m) through the engine camera: { x, y, on, ang } (screen px; off-screen points clamp to the edge). */
export function projectSim(camera, o, p, w, h) {
  const rx = p.x / 100 - o.x, ry = p.y / 100 - o.y, rz = p.z / 100 - o.z;
  const v = camera.viewMatrix.elements, P = camera.projectionMatrix.elements;
  const vx = v[0] * rx + v[4] * ry + v[8] * rz + v[12], vy = v[1] * rx + v[5] * ry + v[9] * rz + v[13], vz = v[2] * rx + v[6] * ry + v[10] * rz + v[14];
  if (vz >= -1e-6) { const a = Math.atan2(vy, vx); return { x: w / 2 - Math.cos(a) * w * 0.42, y: h / 2 + Math.sin(a) * h * 0.42, on: false, ang: a + Math.PI }; }
  const cx = P[0] * vx + P[8] * vz, cy = P[5] * vy + P[9] * vz, cw = -vz;
  const x = (cx / cw * 0.5 + 0.5) * w, y = (-cy / cw * 0.5 + 0.5) * h, inset = 34;
  const on = x >= inset && x <= w - inset && y >= inset && y <= h - inset;
  return { x: Math.min(w - inset, Math.max(inset, x)), y: Math.min(h - inset, Math.max(inset, y)), on, ang: Math.atan2(y - h / 2, x - w / 2) };
}

export const fmtDist = (m) => (m >= 1e6 ? `${Math.round(m / 1e3).toLocaleString('en-GB')} km` : m >= 1e4 ? `${(m / 1e3).toFixed(0)} km` : m >= 1e3 ? `${(m / 1e3).toFixed(1)} km` : `${Math.round(m)} m`);

/**
 * markers: [{ p (sim m), label, dist, kind: 'signal'|'target', scan: null | { progress, inRange, onTarget, range } }]
 */
export function drawDiscoveryHud(c, w, h, camera, originShift, markers, hudMode, time) {
  if (!markers.length || !camera || !camera.viewMatrix) return;
  palette(time);
  const cine = hudMode === 'CINEMATIC';
  c.save();
  c.font = `500 11px 'Geist Mono', ui-monospace, monospace`; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.shadowColor = 'rgba(0,0,0,0.85)'; c.shadowBlur = 2;
  for (const m of markers) {
    const q = projectSim(camera, originShift, m.p, w, h), col = m.kind === 'target' ? COL.caution : COL.nav;
    c.strokeStyle = col; c.fillStyle = col; c.lineWidth = 1.4;
    if (q.on) {
      if (m.scan && m.scan.inRange) drawScan(c, q, m);
      else { // anomaly: an open circle with a centre tick, no fill
        c.beginPath(); c.arc(q.x, q.y, 9, 0, Math.PI * 2); c.stroke();
        c.beginPath(); c.moveTo(q.x, q.y - 3); c.lineTo(q.x, q.y + 3); c.stroke();
      }
      if (!cine || m.scan) c.fillText(`${m.label}  ${fmtDist(m.dist)}`, q.x, q.y - (m.scan && m.scan.inRange ? 40 : 22));
      if (m.scan && !cine) {
        c.fillStyle = COL.dim;
        const hint = !m.scan.inRange ? `SCAN RANGE ${fmtDist(m.scan.range)}` : m.scan.onTarget ? `SCANNING ${Math.floor(m.scan.progress * 100)}%` : m.scan.progress > 0 ? `HOLD IN SIGHTS  ${Math.floor(m.scan.progress * 100)}%` : 'HOLD IN SIGHTS';
        c.fillText(hint, q.x, q.y + (m.scan.inRange ? 42 : 24));
      }
    } else if (!cine || m.scan) { // edge caret
      c.save(); c.translate(q.x, q.y); c.rotate(q.ang);
      c.beginPath(); c.moveTo(10, 0); c.lineTo(-4, -6); c.lineTo(-4, 6); c.closePath(); c.fill(); c.restore();
      c.fillText(m.label, q.x - Math.cos(q.ang) * 30, q.y - Math.sin(q.ang) * 20);
    }
  }
  c.restore();
}

function drawScan(c, q, m) {
  const r = 26, s = m.scan;
  c.globalAlpha = 0.45; c.beginPath(); c.arc(q.x, q.y, r, 0, Math.PI * 2); c.stroke(); c.globalAlpha = 1;
  if (s.progress > 0) { c.lineWidth = 3; c.beginPath(); c.arc(q.x, q.y, r, -Math.PI / 2, -Math.PI / 2 + s.progress * Math.PI * 2); c.stroke(); c.lineWidth = 1.4; }
  for (const [dx, dy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { // corner brackets
    c.beginPath(); c.moveTo(q.x + dx * (r + 8), q.y + dy * (r + 2)); c.lineTo(q.x + dx * (r + 8), q.y + dy * (r + 8)); c.lineTo(q.x + dx * (r + 2), q.y + dy * (r + 8)); c.stroke();
  }
}
