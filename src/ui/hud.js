// Combat HUD and hyperspace banner. DOM writes are cached so a frame only touches what changed;
// moving elements use transforms so the browser never re-lays out the page mid-fight.
import * as THREE from 'three';
import { leadPoint } from '../game/math.js';
import { BOLT_SPEED } from '../game/weapons.js';
import { HYPER_DURATION } from '../game/game.js';

const $ = (id) => document.getElementById(id);
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _lead = new THREE.Vector3();
const RADAR_RANGE = 900;

export class Hud {
  constructor(game) {
    this.game = game;
    this.root = $('hud');
    this.cache = new Map();
    this.el = {};
    for (const id of ['hud-sector', 'hud-wave', 'hud-hostiles', 'hud-score', 'hud-combo', 'killfeed', 'markers', 'target-box', 'tb-lock-arc', 'tb-name', 'tb-dist', 'tb-shield', 'tb-hull',
      'lead-pip', 'converge', 'crosshair', 'aim-cursor', 'warn-missile', 'warn-bounds', 'warn-heat', 'warn-hull', 'hud-banner', 'bn-title', 'bn-sub', 'click-hint',
      'g-shield', 'v-shield', 'g-hull', 'v-hull', 'g-boost', 'v-boost', 'radar', 'v-speed', 'g-thr', 'g-heat', 'missile-pips', 'lock-state', 'perf',
      'hyper-banner', 'hs-title', 'hs-sub', 'hs-bar', 'hs-dest', 'hs-abort', 'hs-skip', 'flash', 'damage-flash']) {
      this.el[id] = $(id);
    }
    this.radar = this.el.radar.getContext('2d');
    this.radarTimer = 0;
    this.markerPool = [];
    this.bannerTimer = 0;
    this.showFps = false;
    this.pipCount = -1;
    this.bindEvents();
  }

  // ---------- cached DOM writes ----------
  text(id, value) {
    const key = 't:' + id;
    if (this.cache.get(key) === value) return;
    this.cache.set(key, value);
    this.el[id].textContent = value;
  }
  toggle(id, show) {
    const key = 'h:' + id;
    if (this.cache.get(key) === show) return;
    this.cache.set(key, show);
    this.el[id].classList.toggle('hidden', !show);
  }
  cls(id, name, on) {
    const key = 'c:' + id + name;
    if (this.cache.get(key) === on) return;
    this.cache.set(key, on);
    this.el[id].classList.toggle(name, on);
  }
  bar(id, frac) {
    const v = Math.round(Math.max(0, Math.min(1, frac)) * 200) / 200;
    const key = 'b:' + id;
    if (this.cache.get(key) === v) return;
    this.cache.set(key, v);
    this.el[id].style.transform = `scaleX(${v})`;
  }
  place(el, x, y, extra = '') {
    el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)${extra}`;
  }

  bindEvents() {
    const g = this.game;
    g.on('sector', ({ system, waves }) => {
      this.text('hud-sector', system.name.toUpperCase());
      this.text('hud-wave', `WAVE 0/${waves}`);
      this.banner(system.name.toUpperCase(), `${system.code} // ${waves} WAVES INBOUND // STAND BY`, 3.4);
      this.el.killfeed.textContent = '';
    });
    g.on('wave', ({ index, total, final, roster }) => {
      this.text('hud-wave', `WAVE ${index + 1}/${total}`);
      const boss = roster.dreadnought ? 'CAPITAL SHIP DETECTED' : roster.gunship ? 'HEAVY GUNSHIPS DETECTED' : `${Object.values(roster).reduce((a, b) => a + b, 0)} CONTACTS`;
      this.banner(final ? 'FINAL WAVE' : `WAVE ${index + 1}`, boss, 2.6, final);
    });
    g.on('wave-clear', () => this.banner('WAVE CLEARED', 'REARM AND REGROUP', 2.4));
    g.on('cleared', () => this.banner('SECTOR CLEARED', 'ALL HOSTILES DESTROYED', 3));
    g.on('kill', ({ enemy, points, combo }) => {
      const div = document.createElement('div');
      div.innerHTML = `<b>${enemy.def.name}</b> DESTROYED +${points}${combo > 1 ? ` <em>x${Math.min(4, combo)}</em>` : ''}`;
      const feed = this.el.killfeed;
      feed.prepend(div);
      while (feed.children.length > 5) feed.lastChild.remove();
      setTimeout(() => div.remove(), 3000);
    });
    g.on('damage', ({ shield }) => {
      const el = this.el['damage-flash'];
      el.className = shield ? 'shield' : 'hull';
      el.style.transition = 'none';
      el.style.opacity = shield ? '0.6' : '1';
      requestAnimationFrame(() => { el.style.transition = ''; el.style.opacity = '0'; });
    });
    g.on('flash', (strength) => {
      const el = this.el.flash;
      el.style.transition = 'none';
      el.style.opacity = String(strength);
      requestAnimationFrame(() => requestAnimationFrame(() => { el.style.transition = ''; el.style.opacity = '0'; }));
    });
    g.on('hyper-stage', (st) => {
      this.text('hs-title', st.title);
      this.text('hs-sub', st.desc);
      this.el['hs-abort'].classList.toggle('off', !st.cancel);
    });
    g.on('pickup', (kind) => this.banner(kind === 'repair' ? 'HULL REPAIRED' : 'MISSILES RELOADED', '', 1.2));
  }

  banner(title, sub, seconds, red = false) {
    this.text('bn-title', title);
    this.text('bn-sub', sub);
    this.el['hud-banner'].classList.toggle('red', red);
    // Restart the entry animation.
    const b = this.el['hud-banner'];
    b.classList.add('hidden'); this.cache.set('h:hud-banner', false);
    void b.offsetWidth;
    this.toggle('hud-banner', true);
    this.bannerTimer = seconds;
  }

  // ---------- per frame ----------
  update(dt) {
    const g = this.game;
    const mode = g.mode;
    if (mode === 'hyper') {
      this.toggle('hyper-banner', true);
      const sys = g.targetSystem;
      this.text('hs-dest', `DESTINATION // ${sys}`);
      this.bar('hs-bar', g.hyperT / HYPER_DURATION);
    } else {
      this.toggle('hyper-banner', false);
    }
    if (mode !== 'combat') return;

    const p = g.player;
    const cam = g.r.camera;
    const W = g.r.width, H = g.r.height;

    if (this.bannerTimer > 0) { this.bannerTimer -= dt; if (this.bannerTimer <= 0) this.toggle('hud-banner', false); }

    // Top row.
    this.text('hud-score', g.score.toLocaleString('en-US'));
    this.text('hud-combo', g.combo > 1 ? `COMBO x${Math.min(4, g.combo)}` : '');
    const alive = g.enemies.alive;
    this.text('hud-hostiles', `${alive} ${alive === 1 ? 'HOSTILE' : 'HOSTILES'}`);

    // Gauges.
    this.bar('g-shield', p.maxShield ? p.shield / p.maxShield : 0);
    this.text('v-shield', String(Math.ceil(p.shield)));
    this.bar('g-hull', p.hull / p.maxHull);
    this.text('v-hull', String(Math.max(0, Math.ceil(p.hull))));
    const low = p.hull < p.maxHull * 0.3;
    if (this.cache.get('lowhull') !== low) { this.cache.set('lowhull', low); this.el['g-hull'].parentElement.classList.toggle('low', low); }
    this.bar('g-boost', p.boost / p.maxBoost);
    this.text('v-boost', String(Math.round(p.boost)));
    this.text('v-speed', String(Math.round(p.speed / 0.12)).padStart(3, '0'));
    this.bar('g-thr', p.throttle);
    this.bar('g-heat', p.heat / 100);
    if (this.pipCount !== p.missiles + p.maxMissiles * 100) {
      this.pipCount = p.missiles + p.maxMissiles * 100;
      let html = '';
      for (let i = 0; i < p.maxMissiles; i++) html += i < p.missiles ? '<i></i>' : '<i class="empty"></i>';
      this.el['missile-pips'].innerHTML = html;
    }

    // Lock state.
    let lockText = 'NO TARGET', lockCls = '';
    if (p.target && p.target.alive) {
      if (p.locked) { lockText = 'MISSILE LOCK'; lockCls = 'locked'; }
      else if (p.lock > 0) { lockText = `LOCKING ${Math.round(p.lock * 100)}%`; lockCls = 'seeking'; }
      else lockText = p.missiles ? 'TARGET: HOLD IN SIGHT' : 'NO MISSILES';
    }
    this.text('lock-state', lockText);
    this.cls('lock-state', 'locked', lockCls === 'locked');
    this.cls('lock-state', 'seeking', lockCls === 'seeking');

    // Warnings.
    this.toggle('warn-missile', p.alive && g.weapons.incoming(p) > 0);
    this.toggle('warn-bounds', p.alive && p.outOfBounds > 0);
    this.toggle('warn-heat', p.alive && p.overheated);
    this.toggle('warn-hull', p.alive && p.hull < p.maxHull * 0.25);

    const touch = g.input.touch.active;
    this.toggle('click-hint', p.alive && !touch && !g.input.pointerLocked && !g.paused && matchMedia('(pointer: fine)').matches);

    // Crosshair and aim cursor.
    this.toggle('crosshair', p.alive && g.cameraMode === 'cockpit');
    const showCursor = p.alive && !touch;
    this.toggle('aim-cursor', showCursor);
    if (showCursor) this.place(this.el['aim-cursor'], (g.input.aim.x + 1) * 0.5 * W, (g.input.aim.y + 1) * 0.5 * H);
    if (p.alive && this.project(g.aimPoint, cam, W, H, _v)) {
      this.toggle('converge', true);
      this.place(this.el.converge, _v.x, _v.y);
      this.cls('converge', 'assist', !!g.assistTarget);
    } else this.toggle('converge', false);

    this.updateTarget(p, cam, W, H);
    this.updateMarkers(g, cam, W, H);

    this.radarTimer -= dt;
    if (this.radarTimer <= 0) { this.radarTimer = 1 / 30; this.drawRadar(g); }

    if (this.showFps) {
      const s = g.stats;
      this.text('perf', `${Math.round(s.fps)} FPS // ${s.frameMs.toFixed(1)} MS CPU // ${s.drawCalls} DRAWS // ${Math.round(g.r.quality.scale * 100)}% RES`);
    }
  }

  /** World point to screen pixels. Returns false when behind the camera. */
  project(world, cam, W, H, out) {
    out.copy(world).project(cam);
    if (out.z > 1 || out.z < -1) return false;
    out.x = (out.x + 1) * 0.5 * W;
    out.y = (1 - out.y) * 0.5 * H;
    return true;
  }

  updateTarget(p, cam, W, H) {
    const t = p.target;
    if (!p.alive || !t || !t.alive || !this.project(t.pos, cam, W, H, _v) || _v.x < -40 || _v.x > W + 40 || _v.y < -40 || _v.y > H + 40) {
      this.toggle('target-box', false);
      this.toggle('lead-pip', false);
      return;
    }
    this.toggle('target-box', true);
    this.place(this.el['target-box'], _v.x, _v.y);
    this.cls('target-box', 'locked', p.locked);
    this.el['tb-lock-arc'].style.strokeDasharray = `${(p.lock * 100).toFixed(1)} 100`;
    this.text('tb-name', t.def.name);
    this.text('tb-dist', `${Math.round(t.pos.distanceTo(p.pos))}m`);
    this.bar('tb-shield', t.maxShield ? t.shield / t.maxShield : 0);
    this.bar('tb-hull', t.hull / t.maxHull);
    // Lead indicator: where to put the guns so bolts meet the target.
    _w.copy(t.vel).sub(p.vel);
    leadPoint(_lead, p.pos, t.pos, _w, BOLT_SPEED);
    if (this.project(_lead, cam, W, H, _v)) {
      this.toggle('lead-pip', true);
      this.place(this.el['lead-pip'], _v.x, _v.y, ' rotate(45deg)');
    } else this.toggle('lead-pip', false);
  }

  marker(i) {
    let m = this.markerPool[i];
    if (!m) {
      m = { el: document.createElement('div'), kind: '' };
      this.el.markers.appendChild(m.el);
      this.markerPool.push(m);
    }
    return m;
  }

  updateMarkers(g, cam, W, H) {
    let n = 0;
    const p = g.player;
    const margin = 28;
    if (p.alive) {
      for (const e of g.enemies.list) {
        if (!e.alive || e === p.target) continue;
        const m = this.marker(n++);
        const onScreen = this.project(e.pos, cam, W, H, _v) && _v.x > 0 && _v.x < W && _v.y > 0 && _v.y < H;
        if (onScreen) {
          const kind = e.def.boss ? 'mk box boss' : 'mk box';
          if (m.kind !== kind) { m.kind = kind; m.el.className = kind; }
          this.place(m.el, _v.x, _v.y);
        } else {
          if (m.kind !== 'mk arrow') { m.kind = 'mk arrow'; m.el.className = 'mk arrow'; }
          // Direction in camera space, pinned to an ellipse at the screen edge.
          _w.copy(e.pos).applyMatrix4(cam.matrixWorldInverse);
          let ang = Math.atan2(-_w.y, _w.x);
          const rx = W / 2 - margin, ry = H / 2 - margin;
          const x = W / 2 + Math.cos(ang) * rx, y = H / 2 + Math.sin(ang) * ry;
          this.place(m.el, x, y, ` rotate(${(ang * 180 / Math.PI + 90).toFixed(0)}deg)`);
        }
        m.el.style.display = '';
      }
      for (const pk of g.pickups) {
        if (!this.project(pk.mesh.position, cam, W, H, _v)) continue;
        const m = this.marker(n++);
        if (m.kind !== 'mk pickup') { m.kind = 'mk pickup'; m.el.className = 'mk pickup'; }
        this.place(m.el, _v.x, _v.y, ' rotate(45deg)');
        m.el.style.borderColor = pk.kind === 'repair' ? '' : 'var(--amber)';
        m.el.style.display = '';
      }
    }
    for (let i = n; i < this.markerPool.length; i++) this.markerPool[i].el.style.display = 'none';
  }

  drawRadar(g) {
    const ctx = this.radar;
    const S = 200, c = S / 2;
    ctx.clearRect(0, 0, S, S);
    ctx.strokeStyle = 'rgba(0,229,255,0.18)';
    ctx.lineWidth = 1;
    for (const r of [0.33, 0.66, 0.98]) { ctx.beginPath(); ctx.arc(c, c, c * r, 0, Math.PI * 2); ctx.stroke(); }
    ctx.beginPath(); ctx.moveTo(c, 4); ctx.lineTo(c, S - 4); ctx.moveTo(4, c); ctx.lineTo(S - 4, c); ctx.stroke();
    // View cone.
    ctx.fillStyle = 'rgba(0,229,255,0.06)';
    ctx.beginPath(); ctx.moveTo(c, c); ctx.arc(c, c, c, -Math.PI / 2 - 0.55, -Math.PI / 2 + 0.55); ctx.closePath(); ctx.fill();
    const p = g.player;
    _q.copy(p.quat).invert();
    const plot = (pos, color, size, square) => {
      _v.copy(pos).sub(p.pos).applyQuaternion(_q);
      const d = Math.hypot(_v.x, _v.z);
      let x = _v.x / RADAR_RANGE, y = _v.z / RADAR_RANGE;
      if (d > RADAR_RANGE) { x *= RADAR_RANGE / d; y *= RADAR_RANGE / d; }
      const px = c + x * (c - 6), py = c + y * (c - 6);
      ctx.fillStyle = color;
      ctx.globalAlpha = _v.y > 30 ? 1 : _v.y < -30 ? 0.55 : 0.8;
      if (square) ctx.fillRect(px - size, py - size, size * 2, size * 2);
      else { ctx.beginPath(); ctx.arc(px, py, size, 0, Math.PI * 2); ctx.fill(); }
      // Tick shows above/below.
      if (Math.abs(_v.y) > 30) { ctx.fillRect(px - 0.5, py, 1, _v.y > 0 ? -6 : 6); }
    };
    for (const pk of g.pickups) plot(pk.mesh.position, '#00e676', 2.5, true);
    for (const e of g.enemies.list) {
      if (!e.alive) continue;
      plot(e.pos, e === p.target ? '#ffab00' : '#ff2a55', e.def.boss ? 6 : e.def.turret ? 4 : 3, false);
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#ecf6ff';
    ctx.beginPath(); ctx.moveTo(c, c - 6); ctx.lineTo(c + 4, c + 4); ctx.lineTo(c - 4, c + 4); ctx.closePath(); ctx.fill();
  }
}
