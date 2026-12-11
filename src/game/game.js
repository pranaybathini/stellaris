// The game: owns the world, runs the sector fight, the hyperspace jump and the hangar view.
// UI code reads state from here and calls the public methods; nothing in here touches the DOM
// except the canvas.
import * as THREE from 'three';
import { Renderer } from '../engine/renderer.js';
import { Input } from '../engine/input.js';
import { GameAudio } from '../engine/audio.js';
import { Sky } from '../world/sky.js';
import { SpaceDust, Hyperspace } from '../world/fx.js';
import { AsteroidField } from '../world/asteroids.js';
import { buildHangar } from '../world/hangar.js';
import { buildShip } from '../world/shipBuilder.js';
import { Effects } from './effects.js';
import { Weapons } from './weapons.js';
import { EnemyManager } from './enemies.js';
import { Player } from './player.js';
import { SectorDirector, sectorStars, loadProgress, saveProgress, recordClear } from './sector.js';
import { applyDamage } from './math.js';
import { STAR_SYSTEMS } from '../data/systems.js';
import { CAMPAIGN, DEFAULT_CONFIG, ENEMY_TYPES, tierScaling } from '../data/combat.js';

export const ARENA = 1300;

// The original's eight hyperspace stages, at roughly half speed so a jump takes ~9 s.
export const HYPER_STAGES = [
  { t: 0.0, title: 'STAGE 1 // DESTINATION LOCK', desc: 'ALIGNING QUANTUM VECTOR & LOCKING NAV BEACON', cancel: true },
  { t: 1.1, title: 'STAGE 2 // REACTOR IGNITION', desc: 'CHERENKOV COILS CHARGING // HULL CONDUITS ONLINE', cancel: true },
  { t: 2.3, title: 'STAGE 3 // ACCELERATION BUILDUP', desc: 'APPROACHING RELATIVISTIC THRESHOLD // STAR STREAK INIT', cancel: true },
  { t: 3.5, title: 'STAGE 4 // HYPERSPACE THRESHOLD', desc: 'SPACETIME METRIC FOLDING // POINT OF NO RETURN', cancel: false },
  { t: 4.3, title: 'STAGE 5 // INFINITE HYPERSPACE', desc: 'SUPERLUMINAL TRANSIT IN PROGRESS // LUMINOUS CORRIDOR', cancel: false },
  { t: 6.9, title: 'STAGE 6 // ARRIVAL PREPARATION', desc: 'TARGET MASS SHADOW DETECTED // DECELERATION SEQUENCE', cancel: false },
  { t: 8.0, title: 'STAGE 7 // HYPERSPACE EXIT', desc: 'EMERGING FROM QUANTUM CORRIDOR // ARRIVAL FLASH', cancel: false },
  { t: 8.75, title: 'STAGE 8 // SECTOR ARRIVAL', desc: 'NORMAL SPACE PROPULSION RESTORED // TELEMETRY ONLINE', cancel: false }
];
export const HYPER_DURATION = 9.3;

const CONFIG_KEY = 'stellaris.ship.v2';
const SETTINGS_KEY = 'stellaris.settings.v1';

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _aim = new THREE.Vector3();
const _e = new THREE.Euler();

export function systemById(id) { return STAR_SYSTEMS.find((s) => s.id === id) || STAR_SYSTEMS[0]; }

export class Game {
  constructor(canvas) {
    this.canvas = canvas;
    this.r = new Renderer(canvas);
    this.input = new Input(canvas);
    this.audio = new GameAudio();
    this.listeners = {};
    this.mode = 'title'; // title | hangar | map | hyper | combat | debrief | gameover
    this.paused = false;
    this.time = 0;
    this.timeScale = 1;
    this.cameraMode = 'chase';
    this.settings = loadJSON(SETTINGS_KEY, { audio: true, quality: 'auto', sensitivity: 1, invertY: false });
    this.audio.enabled = this.settings.audio;
    if (this.settings.quality !== 'auto') { this.r.setPreset(this.settings.quality); this.r.quality.enabled = false; this.r.autoPreset = false; }
    this.input.sensitivity = this.settings.sensitivity;

    this.progress = loadProgress();
    this.config = { ...DEFAULT_CONFIG, ...loadJSON(CONFIG_KEY, {}) };

    const scene = this.r.scene;
    this.sun = new THREE.DirectionalLight(0xffffff, 2.4);
    this.fill = new THREE.HemisphereLight(0x5577aa, 0x110a08, 0.35);
    scene.add(this.sun, this.sun.target, this.fill);

    this.sky = new Sky(this.r);
    this.dust = new SpaceDust(this.r.preset.dust);
    scene.add(this.dust.group);
    this.hyper = new Hyperspace();
    this.r.camera.add(this.hyper.group);
    scene.add(this.r.camera);
    this.asteroids = new AsteroidField();
    scene.add(this.asteroids.group);
    this.fx = new Effects(scene, this.r.preset.particles);
    this.weapons = new Weapons(scene, this.fx);
    this.enemies = new EnemyManager(scene);
    this.player = new Player(scene);
    this.player.setConfig(this.config);

    this.hangar = buildHangar();
    this.hangar.visible = false;
    scene.add(this.hangar);
    this.hangarShip = null;
    this.hangarView = { yaw: 0.6, pitch: 0.22, dist: 12, autoSpin: true, lights: true, drag: null };

    this.pickups = [];
    this.pickupGeo = new THREE.OctahedronGeometry(1.1, 0);
    this.pickupMats = {
      repair: new THREE.MeshBasicMaterial({ color: new THREE.Color(0x00e676).multiplyScalar(2.5), toneMapped: false }),
      missiles: new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffab00).multiplyScalar(2.5), toneMapped: false })
    };

    this.camPos = new THREE.Vector3(0, 3, 12);
    this.camQuat = new THREE.Quaternion();
    this.aimPoint = new THREE.Vector3();
    this.assistTarget = null;

    this.systemId = this.progress.current;
    const tSky = performance.now();
    this.sky.load(systemById(this.systemId));
    this.bootTimes = { skyMs: Math.round(performance.now() - tSky) };
    this.applySun(systemById(this.systemId));

    this.stats = { fps: 60, frameMs: 0, drawCalls: 0, frames: 0 };
    this.lastFrame = performance.now();
    this.loop = this.loop.bind(this);
    this.bindHangarControls();
    // Losing pointer lock mid-fight (Esc) pauses the game, as players expect.
    this.hadLock = false;
    document.addEventListener('pointerlockchange', () => {
      const locked = document.pointerLockElement === this.canvas;
      if (locked) this.hadLock = true;
      else if (this.hadLock && this.mode === 'combat' && this.player.alive && !this.paused) this.setPaused(true);
      if (!locked) this.hadLock = false;
    });
  }

  // ---------- tiny event bus for the UI ----------
  on(name, fn) { (this.listeners[name] ||= []).push(fn); }
  emit(name, data) { for (const fn of this.listeners[name] || []) fn(data); }

  start() { requestAnimationFrame(this.loop); }

  saveSettings() { saveJSON(SETTINGS_KEY, this.settings); }

  setQuality(q) {
    this.settings.quality = q;
    this.saveSettings();
    if (q === 'auto') { this.r.quality.enabled = true; this.r.autoPreset = true; this.r.setPreset('high'); }
    else { this.r.quality.enabled = false; this.r.autoPreset = false; this.r.quality.scale = 1; this.r.setPreset(q); }
  }

  setAudio(on) { this.settings.audio = on; this.audio.setEnabled(on); this.saveSettings(); }

  applySun(sys) {
    this.sun.color.set(sys.sunColor);
    this.sun.position.set(...sys.sunDir).normalize().multiplyScalar(100);
    this.dust.uniforms.uColor.value.set(sys.sunColor).lerp(new THREE.Color(0xffffff), 0.5);
  }

  // ---------- config / hangar ----------
  setConfig(cfg) {
    this.config = { ...cfg };
    saveJSON(CONFIG_KEY, this.config);
    this.player.setConfig(this.config);
    if (this.mode === 'hangar') this.showHangarShip();
  }

  showHangarShip() {
    if (this.hangarShip) this.r.scene.remove(this.hangarShip);
    this.hangarShip = buildShip(this.config, { individualPlumes: true });
    this.hangarShip.position.y = 0.3;
    this.r.scene.add(this.hangarShip);
  }

  enterHangar() {
    this.leaveCombat();
    this.mode = 'hangar';
    this.hangar.visible = true;
    this.asteroids.group.visible = false;
    this.dust.group.visible = false;
    this.r.skyScene.visible = false;
    this.r.skyScene.background = new THREE.Color(0x02050a);
    this.r.scene.environmentIntensity = 0.55;
    this.sun.intensity = 0.6;
    this.showHangarShip();
    this.r.camera.fov = 50; this.r.camera.updateProjectionMatrix();
    this.emit('mode', this.mode);
  }

  leaveHangar() {
    this.hangar.visible = false;
    if (this.hangarShip) { this.r.scene.remove(this.hangarShip); this.hangarShip = null; }
    this.r.skyScene.visible = true;
    this.r.skyScene.background = this.sky.cube.texture;
    this.r.scene.environmentIntensity = 0.9;
    this.sun.intensity = 2.4;
    this.asteroids.group.visible = true;
    this.dust.group.visible = true;
    this.r.camera.fov = 65; this.r.camera.updateProjectionMatrix();
  }

  bindHangarControls() {
    const v = this.hangarView;
    this.canvas.addEventListener('pointerdown', (e) => { if (this.mode === 'hangar') { v.drag = { x: e.clientX, y: e.clientY }; v.autoSpin = false; this.emit('hangar-spin', false); } });
    addEventListener('pointerup', () => { v.drag = null; });
    addEventListener('pointermove', (e) => {
      if (!v.drag || this.mode !== 'hangar') return;
      v.yaw -= (e.clientX - v.drag.x) * 0.008;
      v.pitch = THREE.MathUtils.clamp(v.pitch + (e.clientY - v.drag.y) * 0.006, -0.1, 1.1);
      v.drag = { x: e.clientX, y: e.clientY };
    });
    this.canvas.addEventListener('wheel', (e) => { if (this.mode === 'hangar') v.dist = THREE.MathUtils.clamp(v.dist + e.deltaY * 0.01, 7, 22); }, { passive: true });
  }

  updateHangar(dt) {
    const v = this.hangarView;
    if (v.autoSpin) v.yaw += dt * 0.25;
    const cam = this.r.camera;
    cam.position.set(Math.sin(v.yaw) * Math.cos(v.pitch) * v.dist, 0.6 + Math.sin(v.pitch) * v.dist, Math.cos(v.yaw) * Math.cos(v.pitch) * v.dist);
    cam.lookAt(0, 0.2, 0);
    this.hangar.userData.update(this.time, v.lights);
    if (this.hangarShip) {
      this.hangarShip.position.y = 0.3 + Math.sin(this.time * 1.3) * 0.08;
      const test = v.engineTest ? 1.8 : 0.35;
      for (const p of this.hangarShip.userData.plumes) {
        p.scale.z = test * (0.92 + Math.random() * 0.1);
        p.material.uniforms.uIntensity.value = test;
        p.material.uniforms.uTime.value = this.time;
      }
    }
  }

  toTitle() {
    if (this.mode === 'hangar') this.leaveHangar();
    this.leaveCombat();
    this.mode = 'title';
    this.input.releaseLock();
    this.emit('mode', this.mode);
  }

  // ---------- galaxy map / jump ----------
  openMap() {
    if (this.mode === 'hangar') this.leaveHangar();
    this.leaveCombat();
    this.mode = 'map';
    this.input.releaseLock();
    this.emit('mode', this.mode);
  }

  /** Start the hyperspace jump to a sector. */
  jump(systemId) {
    if (!this.progress.unlocked.includes(systemId)) return false;
    if (this.mode === 'hangar') this.leaveHangar();
    this.leaveCombat();
    this.audio.init();
    this.targetSystem = systemId;
    this.mode = 'hyper';
    this.hyperT = 0;
    this.hyperStage = -1;
    this.hyperLoaded = false;
    this.player.spawn(_v.set(0, 0, 0), _w.set(0, 0, -1));
    this.player.throttle = 0.3;
    this.asteroids.group.visible = false;
    this.camPos.set(0, 4, 18);
    this.audio.hyperSweep(true);
    this.emit('mode', this.mode);
    return true;
  }

  abortJump() {
    const st = HYPER_STAGES[Math.max(0, this.hyperStage)];
    if (this.mode !== 'hyper' || !st.cancel) return false;
    this.hyper.update(this.time, 0, 0, 0);
    this.player.mesh.visible = false;
    this.asteroids.group.visible = true;
    this.audio.hyperSweep(false);
    this.openMap();
    return true;
  }

  skipJump() {
    if (this.mode !== 'hyper') return;
    if (!this.hyperLoaded) this.loadSector(this.targetSystem);
    this.hyperT = HYPER_DURATION;
  }

  updateHyper(dt) {
    this.hyperT += dt;
    const t = this.hyperT;
    let stage = 0;
    for (let i = 0; i < HYPER_STAGES.length; i++) if (t >= HYPER_STAGES[i].t) stage = i;
    if (stage !== this.hyperStage) {
      this.hyperStage = stage;
      this.emit('hyper-stage', { index: stage, ...HYPER_STAGES[stage] });
      if (stage === 3) { this.emit('flash', 0.9); this.audio.hyperSweep(true); }
      if (stage === 6) { this.emit('flash', 1); this.audio.hyperSweep(false); }
    }
    // Load the destination behind the tunnel so the swap is invisible.
    if (!this.hyperLoaded && t > 4.6) this.loadSector(this.targetSystem);

    const charge = THREE.MathUtils.smoothstep(t, 0.4, 3.5);
    const inTunnel = t > 4.3 && t < 8.0;
    const tunnel = inTunnel ? Math.min(1, (t - 4.3) / 0.5) * Math.min(1, (8.0 - t) / 0.5) : 0;
    const streak = t < 4.3 ? charge : t < 8.0 ? 1 : Math.max(0, 1 - (t - 8.0) / 1.0);
    const speed = t < 4.3 ? charge * 0.6 : t < 8.0 ? 1 : Math.max(0.05, 1 - (t - 8.0));
    this.hyper.update(this.time, streak, tunnel, speed);
    this.r.skyScene.visible = !inTunnel;
    this.fx.shake = Math.max(this.fx.shake, charge * 0.35 + tunnel * 0.25);
    this.r.camera.fov = 65 + speed * 30;
    this.r.camera.updateProjectionMatrix();

    const p = this.player;
    p.angVel.set(0, 0, 0);
    p.throttle = 0.3 + charge * 0.7;
    p.syncMesh(this.time, false);
    for (const pl of p.plumes) { pl.scale.z = 1 + streak * 2.5; pl.material.uniforms.uIntensity.value = 1 + streak * 1.5; }
    // Chase camera falls back as the ship surges forward.
    _v.set(0, 2.6 + speed * 0.6, 11 + speed * 7).applyQuaternion(p.quat).add(p.pos);
    this.camPos.lerp(_v, 1 - Math.exp(-dt * 6));
    this.r.camera.position.copy(this.camPos);
    this.r.camera.quaternion.copy(p.quat);
    this.applyShake();
    this.audio.engine(p.throttle, false, streak, true);

    if (t >= HYPER_DURATION) {
      this.hyper.update(this.time, 0, 0, 0);
      this.r.skyScene.visible = true;
      this.r.camera.fov = 65; this.r.camera.updateProjectionMatrix();
      this.beginSector();
    }
  }

  // ---------- sector ----------
  loadSector(systemId) {
    const sys = systemById(systemId);
    this.systemId = systemId;
    this.system = sys;
    this.sky.load(sys);
    this.applySun(sys);
    this.asteroids.build(sys, ARENA);
    this.hyperLoaded = true;
  }

  beginSector() {
    const p = this.player;
    this.mode = 'combat';
    this.paused = false;
    this.asteroids.group.visible = true;
    this.enemies.clear();
    this.weapons.reset();
    this.clearPickups();
    p.setConfig(this.config);
    p.spawn(_v.set(0, 0, 150), _w.set(0, 0, -1));
    this.camPos.set(0, 4, 165);
    this.camQuat.copy(p.quat);
    this.director = new SectorDirector(this.systemId);
    this.director.start();
    this.scaling = tierScaling(this.director.tier);
    this.score = 0; this.kills = 0; this.hits = 0; this.weapons.shots = 0; this.elapsed = 0;
    this.combo = 0; this.comboTimer = 0;
    this.result = null;
    this.progress.current = this.systemId;
    saveProgress(this.progress);
    this.emit('mode', this.mode);
    this.emit('sector', { system: this.system, waves: this.director.totalWaves, tier: this.director.tier });
    this.input.requestLock();
  }

  leaveCombat() {
    this.enemies.clear();
    this.weapons.reset();
    this.clearPickups();
    this.player.alive = false;
    if (this.player.mesh) this.player.mesh.visible = false;
    this.paused = false;
  }

  restartSector() {
    this.loadSector(this.systemId);
    this.beginSector();
  }

  setPaused(p) {
    if (this.mode !== 'combat') return;
    this.paused = p;
    if (p) this.input.releaseLock(); else this.input.requestLock();
    this.emit('pause', p);
  }

  spawnWave(roster) {
    const p = this.player;
    let i = 0;
    for (const [type, count] of Object.entries(roster)) {
      for (let k = 0; k < count; k++, i++) {
        const def = ENEMY_TYPES[type];
        const dist = def.boss ? 750 : def.turret ? 600 : 480 + Math.random() * 200;
        // Arrive from ahead of the player, spread across a wide arc, so the fight finds you.
        const ang = (Math.random() - 0.5) * 1.8 + (i % 2 ? 0.3 : -0.3);
        _v.copy(p.fwd).applyAxisAngle(_w.set(0, 1, 0), ang);
        _v.y += (Math.random() - 0.5) * 0.4;
        _v.normalize().multiplyScalar(dist).add(p.pos);
        if (_v.length() > ARENA * 0.95) _v.setLength(ARENA * 0.9);
        const e = this.enemies.spawn(type, this.scaling, _v, p.pos);
        this.fx.flashPoint(e.pos, 0xff3355, e.radius * 3, 0.6);
      }
    }
  }

  spawnFighter(type, pos, lookAt) {
    const e = this.enemies.spawn(type, this.scaling, pos, lookAt);
    this.fx.flashPoint(e.pos, 0xff3355, 6, 0.4);
    return e;
  }

  updateCombat(dt) {
    const p = this.player;
    const inp = this.input;
    this.elapsed += dt;

    // Director: waves.
    const ev = this.director.update(dt, this.enemies.alive);
    if (ev) {
      if (ev.type === 'wave') {
        this.spawnWave(ev.roster);
        this.emit('wave', { index: ev.index, total: this.director.totalWaves, final: ev.final, roster: ev.roster });
        this.audio.warning();
      } else if (ev.type === 'wave-clear') {
        this.emit('wave-clear', { index: ev.index });
      } else if (ev.type === 'cleared') {
        this.finishSector();
      }
    }

    if (p.alive) {
      inp.update();
      const keyPitch = (inp.down('ArrowUp') ? -1 : 0) + (inp.down('ArrowDown') ? 1 : 0);
      const keyYaw = (inp.down('ArrowLeft') || inp.down('KeyA') ? 1 : 0) + (inp.down('ArrowRight') || inp.down('KeyD') ? -1 : 0);
      const roll = (inp.down('KeyQ') ? 1 : 0) + (inp.down('KeyE') ? -1 : 0);
      const t = inp.touch;
      const aimX = t.active ? t.stick.x : inp.aim.x;
      const aimY = (t.active ? t.stick.y : inp.aim.y) * (this.settings.invertY ? -1 : 1);
      p.fly(dt, {
        aimX: inp.mouseAim || t.active ? aimX : 0,
        aimY: inp.mouseAim || t.active ? aimY : 0,
        pitchKeys: keyPitch * (this.settings.invertY ? -1 : 1),
        yawKeys: keyYaw,
        roll,
        throttleDelta: (inp.down('KeyW') ? 1 : 0) - (inp.down('KeyS') ? 1 : 0),
        boost: inp.down('ShiftLeft') || inp.down('ShiftRight') || t.boost
      }, ARENA);

      // Targeting.
      if (inp.hit('KeyT') || inp.clicked[1]) this.cycleTarget();
      if (!p.target || !p.target.alive) this.autoTarget();
      const lockEvent = p.updateLock(dt, this.audio);
      if (lockEvent) this.emit('locked', p.target);

      // Guns converge on the aim-assist point.
      this.assistTarget = p.aimPoint(this.aimPoint, this.enemies.list);
      if (inp.mouse.down[0] || inp.down('Space') || t.fire) p.shoot(this.weapons, this.fx, this.audio, this.aimPoint);
      if (inp.hit('KeyF') || inp.clicked[2] || t.missile) { t.missile = false; if (p.fireMissile(this.weapons, this.audio)) this.emit('missile', p.missiles); }
      if (inp.hit('KeyC')) this.toggleCamera();

      this.collidePlayer(dt);
    }

    this.asteroids.update(dt);
    this.enemies.update(dt, {
      player: p, rocks: this.asteroids.rocks, weapons: this.weapons, fx: this.fx, audio: this.audio, scaling: this.scaling,
      arena: ARENA, time: this.time,
      spawnFighter: (type, pos, look) => this.spawnFighter(type, pos, look),
      countAlive: () => this.enemies.alive,
      onEnemyMissile: () => this.emit('incoming')
    });
    this.weapons.update(dt, {
      player: p, enemies: this.enemies.list, rocks: this.asteroids.rocks,
      onBoltHit: (b, target, kind, point) => this.onBoltHit(b, target, kind, point),
      onMissileHit: (m, victim, kind) => this.onMissileHit(m, victim, kind)
    });
    this.updatePickups(dt);
    if (this.comboTimer > 0) { this.comboTimer -= dt; if (this.comboTimer <= 0) this.combo = 0; }

    // Engine audio and exhaust.
    this.audio.engine(p.alive ? p.throttle : 0, p.boosting, 0, p.alive);
    if (p.alive) p.syncMesh(this.time, this.cameraMode === 'cockpit');
    this.updateCombatCamera(dt);
  }

  updateCombatCamera(dt) {
    const p = this.player;
    const cam = this.r.camera;
    const r = (this.player.mesh && this.player.mesh.userData.radius) || 5;
    if (p.alive) {
      if (this.cameraMode === 'cockpit') {
        _v.set(0, 0.55, -0.9).applyQuaternion(p.quat).add(p.pos);
        this.camPos.copy(_v);
        this.camQuat.copy(p.quat);
      } else {
        const back = 5 + r * 1.25 + (p.boosting ? 2.5 : 0);
        _v.set(0, 1.4 + r * 0.32, back).applyQuaternion(p.quat).add(p.pos);
        this.camPos.lerp(_v, 1 - Math.exp(-dt * 9));
        _q.copy(p.quat).multiply(new THREE.Quaternion().setFromAxisAngle(_w.set(0, 0, -1), -p.visualRoll * 0.35));
        this.camQuat.slerp(_q, 1 - Math.exp(-dt * 7));
      }
    } else {
      // Ship destroyed: pull back from the wreck so the blast reads as an explosion, not a white screen.
      _v.copy(this.camPos).sub(p.pos);
      const d = _v.length();
      if (d < 70) this.camPos.addScaledVector(_v.normalize(), dt * (90 - d));
    }
    cam.position.copy(this.camPos);
    cam.quaternion.copy(this.camQuat);
    const fov = 65 + (p.boosting ? 10 : 0) + (p.speed / (p.stats ? p.stats.boostSpeedU : 60)) * 4;
    cam.fov += (fov - cam.fov) * Math.min(1, dt * 4);
    cam.updateProjectionMatrix();
    this.applyShake();
  }

  applyShake() {
    const s = this.fx.shake;
    if (s <= 0) return;
    const cam = this.r.camera;
    cam.rotateX((Math.random() - 0.5) * 0.02 * s);
    cam.rotateY((Math.random() - 0.5) * 0.02 * s);
    cam.position.x += (Math.random() - 0.5) * 0.3 * s;
    cam.position.y += (Math.random() - 0.5) * 0.3 * s;
  }

  toggleCamera() {
    this.cameraMode = this.cameraMode === 'chase' ? 'cockpit' : 'chase';
    this.emit('camera', this.cameraMode);
  }

  cycleTarget() {
    const p = this.player;
    // Pick the hostile closest to the crosshair; repeated presses step outward.
    const list = this.enemies.list.filter((e) => e.alive).map((e) => ({ e, a: _v.copy(e.pos).sub(p.pos).normalize().dot(p.fwd) })).sort((a, b) => b.a - a.a);
    if (!list.length) return;
    const idx = list.findIndex((x) => x.e === p.target);
    p.target = list[(idx + 1) % list.length].e;
    p.lock = 0; p.locked = false;
    this.audio.click();
  }

  autoTarget() {
    const p = this.player;
    let best = null, bestA = Math.cos(THREE.MathUtils.degToRad(35));
    for (const e of this.enemies.list) {
      if (!e.alive) continue;
      const a = _v.copy(e.pos).sub(p.pos).normalize().dot(p.fwd);
      if (a > bestA) { bestA = a; best = e; }
    }
    if (best) { p.target = best; p.lock = 0; p.locked = false; }
  }

  collidePlayer() {
    const p = this.player;
    for (const r of this.asteroids.rocks) {
      if (!r.alive) continue;
      const min = r.radius + p.hitRadius;
      const d2 = p.pos.distanceToSquared(r.pos);
      if (d2 > min * min) continue;
      const d = Math.sqrt(d2) || 1;
      const n = _v.copy(p.pos).sub(r.pos).divideScalar(d);
      p.pos.copy(r.pos).addScaledVector(n, min + 0.1);
      const vn = p.vel.dot(n);
      if (vn < 0) {
        p.vel.addScaledVector(n, -vn * 1.6);
        p.speed *= 0.5;
        const sev = Math.min(1, -vn / 40);
        this.damagePlayer(4 + 30 * sev, p.pos, true);
        this.audio.impact(sev);
        this.fx.sparks(p.pos, n, 30, 0xffc070, 25);
      }
    }
    for (const e of this.enemies.list) {
      if (!e.alive) continue;
      const min = e.radius + p.hitRadius;
      if (p.pos.distanceToSquared(e.pos) < min * min) {
        this.damageEnemy(e, 60, p.pos);
        this.damagePlayer(25, p.pos, true);
        const n = _v.copy(p.pos).sub(e.pos).normalize();
        p.pos.copy(e.pos).addScaledVector(n, min + 0.5);
        p.vel.addScaledVector(n, 20);
        this.audio.impact(0.8);
      }
    }
  }

  onBoltHit(b, target, kind, point) {
    if (kind === 'enemy') {
      this.hits++;
      this.damageEnemy(target, b.damage, point, _w.copy(b.vel).normalize().negate());
    } else if (kind === 'player') {
      this.damagePlayer(b.damage, point);
    } else if (kind === 'rock') {
      this.fx.sparks(point, _w.copy(b.vel).normalize().negate(), 6, 0xffd9a0, 18);
      if (b.owner === 0 && this.asteroids.damage(target, b.damage)) this.breakRock(target);
    }
  }

  onMissileHit(m, victim, kind) {
    const pos = m.pos.clone();
    this.fx.explosion(pos, 0.7, m.owner === 0 ? 0xffa040 : 0xff5030);
    this.audio.explosion(0.8, pos.distanceTo(this.player.pos));
    // Blast damage falls off with distance; direct hits take the full warhead.
    if (m.owner === 0) {
      for (const e of this.enemies.list) {
        if (!e.alive) continue;
        const d = e.pos.distanceTo(pos) - e.radius;
        const dmg = e === victim ? m.damage : d < 14 ? m.damage * 0.5 * (1 - d / 14) : 0;
        if (dmg > 0) { if (e === victim) this.hits++; this.damageEnemy(e, dmg, pos); }
      }
    } else if (this.player.alive) {
      const d = this.player.pos.distanceTo(pos);
      if (victim === this.player || d < 12) this.damagePlayer(m.damage * (victim === this.player ? 1 : 0.5), pos);
    }
    for (const r of this.asteroids.rocks) {
      if (r.alive && r.pos.distanceTo(pos) < r.radius + 12 && this.asteroids.damage(r, m.damage)) this.breakRock(r);
    }
  }

  damageEnemy(e, amount, point, normal) {
    if (!e.alive) return;
    const hadShield = e.shield > 0;
    applyDamage(e, amount);
    e.lastHit = this.time;
    if (hadShield) this.fx.sparks(point, normal, 8, 0x66ccff, 22, 0.9);
    else this.fx.sparks(point, normal, 10, 0xffb060, 30);
    this.audio.hit(hadShield);
    this.emit('hit', e);
    if (e.hull <= 0) this.killEnemy(e);
  }

  killEnemy(e) {
    this.enemies.remove(e);
    this.kills++;
    this.combo++;
    this.comboTimer = 4;
    const bonus = Math.min(4, this.combo);
    const points = e.def.score * bonus;
    this.score += points;
    const size = e.def.boss ? 6 : e.def.turret ? 2.2 : 1.1;
    this.fx.explosion(e.pos, size, 0xff7a2a, e.vel);
    if (e.def.boss) setTimeout(() => this.fx.explosion(e.pos.clone().add(new THREE.Vector3(12, 4, -6)), 4, 0xffb060), 260);
    this.fx.shake = Math.min(1.5, this.fx.shake + size * 0.25 * Math.max(0, 1 - e.pos.distanceTo(this.player.pos) / 400));
    this.audio.explosion(size, e.pos.distanceTo(this.player.pos));
    if (Math.random() < e.def.dropChance) this.spawnPickup(e.pos, Math.random() < 0.55 ? 'repair' : 'missiles');
    this.emit('kill', { enemy: e, points, combo: this.combo });
    if (this.player.target === e) { this.player.target = null; this.player.locked = false; this.player.lock = 0; }
  }

  breakRock(r) {
    this.fx.explosion(r.pos, Math.max(0.5, r.radius / 6), 0xc8a27a);
    this.audio.explosion(r.radius / 6, r.pos.distanceTo(this.player.pos));
    this.score += 10;
    if (Math.random() < 0.12) this.spawnPickup(r.pos, Math.random() < 0.5 ? 'repair' : 'missiles');
  }

  damagePlayer(amount, point, collision = false) {
    const p = this.player;
    if (!p.alive || this.godMode) return;
    const hadShield = p.shield > 0;
    applyDamage(p, amount);
    p.sinceHit = 0;
    this.fx.shake = Math.min(1.4, this.fx.shake + (collision ? 0.8 : 0.35));
    this.emit('damage', { shield: hadShield, amount, point: point.clone() });
    if (!collision) this.audio.hit(hadShield);
    if (p.hull <= 0) this.killPlayer();
  }

  killPlayer() {
    const p = this.player;
    p.alive = false;
    p.mesh.visible = false;
    this.fx.explosion(p.pos, 1.6, 0x66e0ff, p.vel);
    this.fx.shake = 1.5;
    this.audio.explosion(2, 0);
    this.timeScale = 0.35;
    this.input.releaseLock();
    setTimeout(() => {
      this.timeScale = 1;
      if (this.mode !== 'combat') return;
      this.mode = 'gameover';
      this.result = { score: this.score, kills: this.kills, system: this.system };
      this.emit('mode', this.mode);
    }, 1600);
  }

  finishSector() {
    const p = this.player;
    const accuracy = this.weapons.shots ? this.hits / this.weapons.shots : 0;
    const hullFraction = p.hull / p.maxHull;
    const stars = sectorStars({ hullFraction, accuracy, seconds: this.elapsed, waves: this.director.totalWaves });
    const score = Math.round(this.score + hullFraction * 500 + accuracy * 500);
    const unlocked = recordClear(this.progress, this.systemId, { score, stars });
    saveProgress(this.progress);
    this.result = { score, stars, kills: this.kills, accuracy, hullFraction, seconds: this.elapsed, unlocked, system: this.system, final: this.systemId === 'AETHERIA' };
    setTimeout(() => {
      if (this.mode !== 'combat') return;
      this.mode = 'debrief';
      this.input.releaseLock();
      this.emit('mode', this.mode);
    }, 2200);
    this.emit('cleared', this.result);
  }

  // ---------- pickups ----------
  spawnPickup(pos, kind) {
    if (this.pickups.length > 8) return;
    const mesh = new THREE.Mesh(this.pickupGeo, this.pickupMats[kind]);
    mesh.position.copy(pos);
    this.r.scene.add(mesh);
    this.pickups.push({ mesh, kind, life: 25 });
  }

  clearPickups() {
    for (const pk of this.pickups) this.r.scene.remove(pk.mesh);
    this.pickups = [];
  }

  updatePickups(dt) {
    const p = this.player;
    for (let i = this.pickups.length - 1; i >= 0; i--) {
      const pk = this.pickups[i];
      pk.life -= dt;
      pk.mesh.rotation.y += dt * 2; pk.mesh.rotation.x += dt;
      const d = pk.mesh.position.distanceTo(p.pos);
      if (p.alive && d < 40) pk.mesh.position.lerp(p.pos, Math.min(1, dt * (60 / Math.max(d, 1))));
      if (p.alive && d < 4) {
        if (pk.kind === 'repair') p.hull = Math.min(p.maxHull, p.hull + p.maxHull * 0.3);
        else p.missiles = Math.min(p.maxMissiles, p.missiles + 4);
        this.audio.pickup();
        this.emit('pickup', pk.kind);
        pk.life = 0;
      }
      if (pk.life <= 0) { this.r.scene.remove(pk.mesh); this.pickups.splice(i, 1); }
    }
  }

  // ---------- frame ----------
  loop(now) {
    requestAnimationFrame(this.loop);
    const raw = Math.min(0.05, (now - this.lastFrame) / 1000);
    const frameDelta = now - this.lastFrame;
    this.lastFrame = now;
    const t0 = performance.now();
    const dt = this.paused ? 0 : raw * this.timeScale;
    this.time += dt;

    if (!this.paused) {
      if (this.mode === 'hangar') this.updateHangar(raw);
      else if (this.mode === 'hyper') this.updateHyper(dt);
      else if (this.mode === 'combat') this.updateCombat(dt);
      else this.updateIdle(dt);
    }

    const pr = this.r.renderer.getPixelRatio();
    this.sky.update(this.time, pr);
    const cam = this.r.camera;
    const speedFactor = this.mode === 'combat' && this.player.alive ? Math.max(0, (this.player.speed - 20) / 60) * 0.12 : 0;
    this.dust.update(cam.position, this.player.vel, speedFactor, pr);
    this.fx.update(dt, this.time, this.r.height * pr * 0.5 * cam.projectionMatrix.elements[5]);
    this.emit('frame', dt);
    this.r.render();
    this.input.endFrame();

    // Performance numbers for the HUD and the automated benchmark.
    const ms = performance.now() - t0;
    const s = this.stats;
    s.frames++;
    s.frameMs += (ms - s.frameMs) * 0.05;
    if (frameDelta > 0) s.fps += (1000 / frameDelta - s.fps) * 0.05;
    s.drawCalls = this.r.drawCalls;
    if (!this.paused) this.r.sampleFrame(frameDelta);
  }

  /** Title and map screens: drift slowly through the current system. */
  updateIdle(dt) {
    const cam = this.r.camera;
    this.idleYaw = (this.idleYaw || 0) + dt * 0.02;
    cam.position.set(0, 0, 150);
    _e.set(0.08, this.idleYaw, 0, 'YXZ');
    cam.quaternion.setFromEuler(_e);
    this.asteroids.update(dt);
    this.audio.engine(0, false, 0, false);
  }

  /** Debug and test hooks. */
  killAll() { for (const e of [...this.enemies.list]) if (e.alive) this.killEnemy(e); }
}

function loadJSON(key, fallback) {
  try { const v = JSON.parse(localStorage.getItem(key)); return v && typeof v === 'object' ? { ...fallback, ...v } : fallback; } catch { return fallback; }
}
function saveJSON(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage unavailable */ }
}

export { CAMPAIGN };
