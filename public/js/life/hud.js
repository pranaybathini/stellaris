// Canvas markers for the living universe, drawn through STELLARIS.hooks.hud: event targets (distress beacon, cargo
// pod, next race gate) with their distance, and short vessel labels for nearby civilian traffic. Event markers show in
// every HUD mode but Cinematic; vessel labels show in Simulation, or in Flight within 1.5 km. No per-frame allocation
// besides the canvas text calls.
const fmtD = (m) => (m >= 10e3 ? `${(m / 1e3).toFixed(0)} km` : m >= 1e3 ? `${(m / 1e3).toFixed(1)} km` : `${Math.round(m)} m`);
const COLOR = { distress: '#FF6A5C', pod: '#F2B544', gate: '#FFD23F', vessel: 'rgba(230,235,239,0.72)' };
const P = { x: 0, y: 0, on: false, depth: 0 };
const simP = { x: 0, y: 0, z: 0 };

/** Sim metres -> screen (CSS px). Writes into `out`; returns it. Mirrors journey/ui.js project(). */
export function projectInto(out, camera, originShift, p, w, h) {
  const rx = p.x / 100 - originShift.x, ry = p.y / 100 - originShift.y, rz = p.z / 100 - originShift.z;
  const v = camera.viewMatrix.elements, M = camera.projectionMatrix.elements;
  const vx = v[0] * rx + v[4] * ry + v[8] * rz + v[12], vy = v[1] * rx + v[5] * ry + v[9] * rz + v[13], vz = v[2] * rx + v[6] * ry + v[10] * rz + v[14];
  // off screen (or behind): a caret on an inner ellipse in the target's direction, clear of the corner panels
  if (vz >= -1e-6) { out.on = false; const a = Math.atan2(vy, vx); out.x = w / 2 - Math.cos(a) * w * 0.36; out.y = h / 2 + Math.sin(a) * h * 0.34; out.depth = -vz * 100; return out; }
  const cw = -vz, x = ((M[0] * vx + M[8] * vz) / cw * 0.5 + 0.5) * w, y = (-(M[5] * vy + M[9] * vz) / cw * 0.5 + 0.5) * h;
  const inset = 60;
  out.on = x >= inset && x <= w - inset && y >= inset && y <= h - inset;
  out.depth = cw * 100;
  if (out.on) { out.x = x; out.y = y; return out; }
  const a = Math.atan2(y - h / 2, x - w / 2);
  out.x = w / 2 + Math.cos(a) * w * 0.36; out.y = h / 2 + Math.sin(a) * h * 0.34;
  return out;
}

export function createLifeHud(S, { events, traffic, context }) {
  return function lifeHud(ctx, w, h) {
    const st = S.state;
    if (st.mode !== 'flight' || !S.camera) return;
    const mode = (st.settings && st.settings.hudMode) || 'FLIGHT';
    if (mode === 'CINEMATIC') return;
    const cam = S.camera, o = S.originShift, c = context.c;
    if (!c) return;
    ctx.save();
    ctx.font = '600 12px "Geist Mono", ui-monospace, monospace';
    ctx.textBaseline = 'middle';
    // event targets
    const ms = events.markers;
    for (let i = 0; i < ms.length; i++) {
      const m = ms[i];
      projectInto(P, cam, o, m.pos, w, h);
      const d = Math.hypot(m.pos.x - c.pos.x, m.pos.y - c.pos.y, m.pos.z - c.pos.z);
      const col = COLOR[m.kind] || '#62D2E3';
      ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = 1.5;
      if (P.on) {
        ctx.beginPath();
        if (m.kind === 'gate') ctx.arc(P.x, P.y, 11, 0, Math.PI * 2);
        else { ctx.moveTo(P.x, P.y - 10); ctx.lineTo(P.x + 10, P.y); ctx.lineTo(P.x, P.y + 10); ctx.lineTo(P.x - 10, P.y); ctx.closePath(); }
        ctx.stroke();
        ctx.fillText(`${m.label}  ${fmtD(d)}`, P.x + 16, P.y);
      } else { // edge caret
        const a = Math.atan2(P.y - h / 2, P.x - w / 2);
        ctx.beginPath();
        ctx.moveTo(P.x + Math.cos(a) * 10, P.y + Math.sin(a) * 10);
        ctx.lineTo(P.x + Math.cos(a + 2.5) * 8, P.y + Math.sin(a + 2.5) * 8);
        ctx.lineTo(P.x + Math.cos(a - 2.5) * 8, P.y + Math.sin(a - 2.5) * 8);
        ctx.closePath(); ctx.fill();
        ctx.fillText(fmtD(d), P.x + (Math.cos(a) > 0 ? -60 : 14), P.y);
      }
    }
    // vessel labels
    if (traffic && traffic.enabled) {
      const lim = mode === 'SIMULATION' ? 12000 : 1500;
      ctx.font = '500 11px "Geist Mono", ui-monospace, monospace';
      ctx.fillStyle = COLOR.vessel;
      const vs = traffic.model.vessels;
      for (let i = 0; i < vs.length; i++) {
        const v = vs[i];
        if (!v.active || v.hidden || v.dist > lim) continue;
        if (!traffic.toSim(v.site, v.pos, simP)) continue;
        projectInto(P, cam, o, simP, w, h);
        if (!P.on) continue;
        ctx.fillText(v.name, P.x + 8, P.y - 8);
        if (mode === 'SIMULATION') ctx.fillText(`${v.reg} ${fmtD(v.dist)}`, P.x + 8, P.y + 6);
      }
    }
    ctx.restore();
  };
}
