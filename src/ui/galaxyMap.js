// Galaxy map: the campaign route drawn on a 2D canvas over the live sky.
import { STAR_SYSTEMS } from '../data/systems.js';
import { CAMPAIGN } from '../data/combat.js';

const hex = (n) => '#' + n.toString(16).padStart(6, '0');

export class GalaxyMap {
  constructor(canvas, onSelect) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onSelect = onSelect;
    this.progress = null;
    this.selected = null;
    this.visible = false;
    this.hover = null;
    this.nodes = [];
    this.draw = this.draw.bind(this);
    canvas.addEventListener('pointermove', (e) => {
      const n = this.hit(e);
      this.hover = n ? n.sys.id : null;
      canvas.style.cursor = n ? 'pointer' : 'default';
    });
    canvas.addEventListener('click', (e) => {
      const n = this.hit(e);
      if (n) this.onSelect(n.sys.id);
    });
  }

  show(progress, selected) {
    this.progress = progress;
    this.selected = selected;
    if (!this.visible) { this.visible = true; requestAnimationFrame(this.draw); }
  }
  hide() { this.visible = false; }
  select(id) { this.selected = id; }

  hit(e) {
    const r = this.canvas.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    let best = null, bestD = 40 * 40;
    for (const n of this.nodes) {
      const d = (n.x - x) ** 2 + (n.y - y) ** 2;
      if (d < bestD) { bestD = d; best = n; }
    }
    return best;
  }

  layout(W, H) {
    const narrow = W < 900;
    const area = narrow ? { x: 40, y: 90, w: W - 80, h: H * 0.5 - 90 } : { x: 70, y: 110, w: W - 470, h: H - 190 };
    this.nodes = STAR_SYSTEMS.map((sys) => ({ sys, x: area.x + sys.mapPos.x * area.w * 1.1 - area.w * 0.08, y: area.y + sys.mapPos.y * area.h * 1.15 - area.h * 0.12 }));
  }

  draw(now) {
    if (!this.visible) return;
    requestAnimationFrame(this.draw);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = this.canvas.clientWidth, H = this.canvas.clientHeight;
    if (this.canvas.width !== Math.round(W * dpr) || this.canvas.height !== Math.round(H * dpr)) {
      this.canvas.width = Math.round(W * dpr); this.canvas.height = Math.round(H * dpr);
    }
    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    this.layout(W, H);
    const t = now / 1000;
    const prog = this.progress;
    const byId = Object.fromEntries(this.nodes.map((n) => [n.sys.id, n]));

    // Routes.
    for (const n of this.nodes) {
      for (const link of CAMPAIGN[n.sys.id].links) {
        const m = byId[link];
        const open = prog.cleared[n.sys.id];
        ctx.strokeStyle = open ? 'rgba(0,229,255,0.55)' : 'rgba(139,171,200,0.16)';
        ctx.lineWidth = open ? 1.6 : 1;
        ctx.setLineDash(open ? [] : [4, 6]);
        ctx.beginPath(); ctx.moveTo(n.x, n.y); ctx.lineTo(m.x, m.y); ctx.stroke();
        if (open) {
          // A pulse travelling along cleared routes.
          const f = (t * 0.35 + n.x * 0.001) % 1;
          ctx.fillStyle = 'rgba(160,245,255,0.9)';
          ctx.beginPath(); ctx.arc(n.x + (m.x - n.x) * f, n.y + (m.y - n.y) * f, 1.8, 0, Math.PI * 2); ctx.fill();
        }
      }
    }
    ctx.setLineDash([]);

    // Systems.
    for (const n of this.nodes) {
      const id = n.sys.id;
      const unlocked = prog.unlocked.includes(id);
      const cleared = prog.cleared[id];
      const sel = id === this.selected;
      const col = hex(n.sys.sunColor);
      const r = 7 + (CAMPAIGN[id].tier - 1) * 1.2;
      if (unlocked) {
        const g = ctx.createRadialGradient(n.x, n.y, 0, n.x, n.y, r * 4.5);
        g.addColorStop(0, col + 'cc'); g.addColorStop(0.3, col + '33'); g.addColorStop(1, col + '00');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(n.x, n.y, r * 4.5, 0, Math.PI * 2); ctx.fill();
      }
      ctx.fillStyle = unlocked ? col : '#1a2a3c';
      ctx.beginPath(); ctx.arc(n.x, n.y, r, 0, Math.PI * 2); ctx.fill();
      if (unlocked && !cleared) {
        // Available, not yet cleared: pulsing ring.
        const pr = r + 6 + ((t * 1.4) % 1) * 12;
        ctx.strokeStyle = `rgba(255,171,0,${0.8 * (1 - ((t * 1.4) % 1))})`;
        ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(n.x, n.y, pr, 0, Math.PI * 2); ctx.stroke();
      }
      if (sel || this.hover === id) {
        ctx.strokeStyle = sel ? '#00e5ff' : 'rgba(0,229,255,0.5)';
        ctx.lineWidth = 1.5;
        const s = r + 9;
        ctx.save(); ctx.translate(n.x, n.y); ctx.rotate(t * 0.6);
        for (let k = 0; k < 4; k++) { ctx.rotate(Math.PI / 2); ctx.beginPath(); ctx.arc(0, 0, s, -0.45, 0.45); ctx.stroke(); }
        ctx.restore();
      }
      ctx.font = '600 11px Consolas, ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = unlocked ? '#ecf6ff' : '#4b6785';
      ctx.fillText(unlocked ? n.sys.name.toUpperCase() : 'UNCHARTED', n.x, n.y + r + 22);
      ctx.font = '10px Consolas, ui-monospace, monospace';
      ctx.fillStyle = cleared ? '#ffab00' : '#4b6785';
      const stars = cleared ? '★'.repeat(cleared.stars) + '☆'.repeat(3 - cleared.stars) : unlocked ? 'TIER ' + CAMPAIGN[id].tier : 'LOCKED';
      ctx.fillText(stars, n.x, n.y + r + 36);
    }
  }
}
