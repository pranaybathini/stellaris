// Galaxy map canvas renderer. Calm by design: no looping animation, the route and selection are drawn still.
import { STAR_SYSTEMS } from './systems-data.js';
import { galCanvas, galCtx, state } from './core.js';
import { pal } from './hud-canvas.js';

const hex = (c) => '#' + c.toString(16).padStart(6, '0');

// Render Interactive 2D Galaxy Star Map
export function renderGalaxyMap() {
  if (state.mode !== 'galaxy') return;
  const g = galCtx, w = galCanvas.width, h = galCanvas.height;
  g.clearRect(0, 0, w, h);

  // Coordinate grid: hairlines
  g.strokeStyle = 'rgba(230, 235, 239, 0.05)';
  g.lineWidth = 1;
  const step = 60;
  g.beginPath();
  for (let x = 0.5; x < w; x += step) { g.moveTo(x, 0); g.lineTo(x, h); }
  for (let y = 0.5; y < h; y += step) { g.moveTo(0, y); g.lineTo(w, y); }
  g.stroke();

  const curSys = STAR_SYSTEMS.find(s => s.id === state.currentSystemId) || STAR_SYSTEMS[0];
  const tgtSys = STAR_SYSTEMS.find(s => s.id === state.targetSystemId) || STAR_SYSTEMS[1];

  // Lanes between neighbouring systems
  g.strokeStyle = 'rgba(230, 235, 239, 0.12)';
  g.beginPath();
  for (let i = 0; i < STAR_SYSTEMS.length; i++) {
    for (let j = i + 1; j < STAR_SYSTEMS.length; j++) {
      const a = STAR_SYSTEMS[i], b = STAR_SYSTEMS[j];
      if (Math.hypot(a.mapPos.x - b.mapPos.x, a.mapPos.y - b.mapPos.y) < 0.36) {
        g.moveTo(a.mapPos.x * w, a.mapPos.y * h);
        g.lineTo(b.mapPos.x * w, b.mapPos.y * h);
      }
    }
  }
  g.stroke();

  // Plotted jump route
  if (curSys.id !== tgtSys.id) {
    g.save();
    g.strokeStyle = pal.nav;
    g.lineWidth = 1.5;
    g.setLineDash([6, 5]);
    g.beginPath();
    g.moveTo(curSys.mapPos.x * w, curSys.mapPos.y * h);
    g.lineTo(tgtSys.mapPos.x * w, tgtSys.mapPos.y * h);
    g.stroke();
    g.restore();
  }

  // Systems: star colour as a faint halo, white core; current = green circle, target = nav diamond (shape, not only colour)
  for (const sys of STAR_SYSTEMS) {
    const sx = sys.mapPos.x * w, sy = sys.mapPos.y * h;
    const isCur = sys.id === curSys.id, isTgt = sys.id === tgtSys.id;

    const grad = g.createRadialGradient(sx, sy, 1, sx, sy, 18);
    grad.addColorStop(0, hex(sys.sunColor) + '99');
    grad.addColorStop(1, hex(sys.sunColor) + '00');
    g.fillStyle = grad;
    g.beginPath(); g.arc(sx, sy, 18, 0, Math.PI * 2); g.fill();

    g.fillStyle = '#ffffff';
    g.beginPath(); g.arc(sx, sy, 3, 0, Math.PI * 2); g.fill();

    g.lineWidth = 1.5;
    if (isCur) {
      g.strokeStyle = pal.safe;
      g.beginPath(); g.arc(sx, sy, 10, 0, Math.PI * 2); g.stroke();
    }
    if (isTgt) {
      g.strokeStyle = pal.nav;
      g.beginPath(); g.moveTo(sx, sy - 14); g.lineTo(sx + 14, sy); g.lineTo(sx, sy + 14); g.lineTo(sx - 14, sy); g.closePath(); g.stroke();
    }

    g.shadowColor = 'rgba(0,0,0,0.85)'; g.shadowBlur = 2;
    g.fillStyle = isTgt ? pal.nav : pal.text;
    g.font = `500 12px ${pal.mono}`;
    g.fillText(sys.name, sx + 20, sy + 4);
    g.fillStyle = pal.text2;
    g.font = `400 10px ${pal.mono}`;
    g.fillText(sys.code + (isCur ? '  CURRENT' : (isTgt ? '  TARGET' : '')), sx + 20, sy + 17);
    g.shadowBlur = 0;
  }
}
