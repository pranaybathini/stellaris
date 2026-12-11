// Menus: title, hangar configurator, galaxy map panel, pause, debrief, game over, settings,
// controls and the touch controls. Everything talks to the Game through its public methods.
import { SHIP_CLASSES, PAINT_PRESETS, MATERIAL_FINISHES, CONFIG_OPTIONS } from '../data/ships.js';
import { DEFAULT_CONFIG, CAMPAIGN, ENEMY_TYPES, combatRatings, computeCombatStats } from '../data/combat.js';
import { STAR_SYSTEMS } from '../data/systems.js';
import { isCampaignComplete } from '../game/sector.js';
import { GalaxyMap } from './galaxyMap.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const sysById = (id) => STAR_SYSTEMS.find((s) => s.id === id);
const starsHtml = (n) => '★'.repeat(n) + '<span class="off">' + '★'.repeat(3 - n) + '</span>';

const OPTION_LABELS = {
  wingStyle: 'WING PROFILE', wingtipStyle: 'WINGTIPS', hullDetail: 'HULL PLATING', finStyle: 'STABILIZERS', equipStyle: 'EQUIPMENT',
  engineType: 'ENGINE ARRAY', exhaustType: 'EXHAUST'
};
// What each module does in a fight, shown under the option grid.
const OPTION_HINTS = {
  wingtipStyle: { laser_pods: 'Four guns instead of two', vortex_fins: '+8% fire rate' },
  hullDetail: { ribbed: '+12% hull', stealth_chines: 'Faster missile lock', dorsal_spine: '+8% gun damage' },
  equipStyle: { shield_pylons: '+35% shields, faster recharge', sensor_array: 'Fast, long-range missile lock', drop_tanks: '+4 missiles, bigger boost tank' },
  finStyle: { x_fins: '+5% hull' }
};

export class Screens {
  constructor(game, hud) {
    this.game = game;
    this.hud = hud;
    this.overlay = null;
    this.overlayReturn = null;
    this.mapSelected = game.progress.current;
    this.map = new GalaxyMap($('map-canvas'), (id) => this.selectSystem(id));
    this.isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
    this.hudVisible = false;

    game.on('mode', (m) => this.onMode(m));
    game.on('pause', (p) => this.onPause(p));
    game.on('hangar-spin', (on) => $('h-spin').classList.toggle('on', on));

    this.bindTitle();
    this.bindHangar();
    this.bindMap();
    this.bindCombatScreens();
    this.bindSettings();
    this.bindTouch();
    this.bindKeys();
    this.onMode(game.mode);
  }

  // ---------- screen switching ----------
  show(id) {
    for (const s of document.querySelectorAll('.screen:not(.overlay)')) s.classList.toggle('active', s.id === id);
  }

  openOverlay(id) {
    this.closeOverlay();
    this.overlay = id;
    $(id).classList.add('active');
  }
  closeOverlay() {
    if (!this.overlay) return;
    $(this.overlay).classList.remove('active');
    this.overlay = null;
  }

  onMode(m) {
    const g = this.game;
    const combat = m === 'combat';
    this.setHud(combat);
    $('touch').classList.toggle('hidden', !(combat && this.isTouch));
    g.input.touch.active = combat && this.isTouch;
    if (m !== 'map') this.map.hide();
    switch (m) {
      case 'title': this.show('scr-title'); this.refreshTitle(); break;
      case 'hangar': this.show('scr-hangar'); this.refreshHangar(); break;
      case 'map': this.show('scr-map'); this.refreshMap(); break;
      case 'debrief': this.show('scr-debrief'); this.refreshDebrief(); break;
      case 'gameover': this.show('scr-gameover'); this.refreshGameover(); break;
      default: this.show(null);
    }
  }

  setHud(on) {
    if (this.hudVisible === on) return;
    this.hudVisible = on;
    $('hud').classList.toggle('hidden', !on);
  }

  onPause(p) {
    this.show(p ? 'scr-pause' : null);
    if (!p) this.closeOverlay();
  }

  // ---------- title ----------
  bindTitle() {
    const g = this.game;
    $('btn-play').onclick = () => { g.audio.init(); g.audio.click(); g.openMap(); };
    $('btn-hangar').onclick = () => { g.audio.init(); g.audio.click(); g.enterHangar(); };
    $('btn-settings').onclick = () => this.openSettings();
    $('btn-controls').onclick = () => this.openOverlay('scr-controls');
  }

  refreshTitle() {
    const p = this.game.progress;
    const n = Object.keys(p.cleared).length;
    $('title-progress').textContent = n ? `${n}/${STAR_SYSTEMS.length} SYSTEMS CLEARED${isCampaignComplete(p) ? ' // CAMPAIGN COMPLETE' : ''}` : '';
    $('btn-play').textContent = n ? 'CONTINUE CAMPAIGN' : 'LAUNCH CAMPAIGN';
  }

  // ---------- hangar ----------
  bindHangar() {
    const g = this.game;
    const classes = $('h-classes');
    classes.innerHTML = Object.values(SHIP_CLASSES).map((c) => `<button data-class="${c.id}">${c.name}<small>${esc(c.role)}</small></button>`).join('');
    classes.onclick = (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      const cls = SHIP_CLASSES[b.dataset.class];
      this.apply({ shipClass: cls.id, ...cls.defaults });
    };
    $('h-name').onchange = (e) => this.apply({ shipName: e.target.value.trim().toUpperCase() || 'UNNAMED' });

    $('h-tabs').onclick = (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      for (const x of $('h-tabs').children) x.classList.toggle('active', x === b);
      for (const t of ['hull', 'paint', 'engines']) $('h-tab-' + t).classList.toggle('hidden', t !== b.dataset.tab);
    };
    // One delegated handler for every option button in the right panel.
    for (const id of ['h-tab-hull', 'h-tab-paint', 'h-tab-engines']) {
      $(id).addEventListener('click', (e) => {
        const b = e.target.closest('button[data-key]');
        if (!b) return;
        const key = b.dataset.key, val = b.dataset.val;
        if (key === 'preset') {
          const p = PAINT_PRESETS.find((x) => x.id === val);
          this.apply({ primaryColor: p.primary, secondaryColor: p.secondary, accentColor: p.accent, engineColor: p.engine, canopyColor: p.canopy, materialFinish: p.finish });
        } else if (key === 'decalPattern') this.apply({ decalPattern: Number(val) });
        else this.apply({ [key]: val });
      });
      $(id).addEventListener('input', (e) => {
        if (e.target.dataset.color) this.apply({ [e.target.dataset.color]: e.target.value }, true);
      });
    }

    const v = g.hangarView;
    $('h-back').onclick = () => { g.audio.click(); g.toTitle(); };
    $('h-spin').onclick = (e) => { v.autoSpin = !v.autoSpin; e.currentTarget.classList.toggle('on', v.autoSpin); };
    $('h-lights').onclick = (e) => { v.lights = !v.lights; e.currentTarget.classList.toggle('on', v.lights); };
    $('h-thrust').onclick = (e) => {
      v.engineTest = !v.engineTest;
      e.currentTarget.classList.toggle('on', v.engineTest);
      g.audio.init();
      if (v.engineTest) g.audio.hyperSweep(true);
    };
    $('h-random').onclick = () => this.apply(randomConfig());
    $('h-default').onclick = () => this.apply({ ...DEFAULT_CONFIG });
    $('h-launch').onclick = () => { g.audio.click(); g.openMap(); };
  }

  /** Merge a change into the ship and rebuild. Colour drags rebuild at most once per frame. */
  apply(change, throttled = false) {
    const g = this.game;
    const cfg = { ...g.config, ...change };
    if (throttled) {
      this.pending = cfg;
      if (!this.pendingFrame) this.pendingFrame = requestAnimationFrame(() => { this.pendingFrame = 0; g.setConfig(this.pending); this.refreshHangar(true); });
      return;
    }
    g.audio.click();
    g.setConfig(cfg);
    this.refreshHangar();
  }

  refreshHangar(skipInputs = false) {
    const cfg = this.game.config;
    const cls = SHIP_CLASSES[cfg.shipClass];
    for (const b of $('h-classes').children) b.classList.toggle('active', b.dataset.class === cfg.shipClass);
    $('h-mass').textContent = `${cls.mass} T`;
    if (document.activeElement !== $('h-name')) $('h-name').value = cfg.shipName;
    $('h-lore').textContent = `${cls.role}. ${cls.lore}`;

    const r = combatRatings(cfg);
    $('h-ratings').innerHTML = [['armor', 'ARMOR'], ['firepower', 'FIREPOWER'], ['speed', 'SPEED'], ['agility', 'AGILITY'], ['missiles', 'MISSILES']]
      .map(([k, n]) => `<div class="rating r-${k}"><span>${n}</span><div class="track"><i style="width:${r[k]}%"></i></div><b>${r[k]}</b></div>`).join('');
    const s = computeCombatStats(cfg);
    $('h-stats').innerHTML = [
      ['CRUISE SPEED', `${s.maxSpeed} M/S`], ['BOOST SPEED', `${s.boostSpeed} M/S`], ['ACCELERATION', s.accel], ['MANEUVER', s.maneuver],
      ['HULL / SHIELD', `${s.hull} / ${s.shield}`], ['GUNS', `${s.guns} x ${s.gunDamage} DMG @ ${s.fireRate}/S`], ['MISSILES', s.missiles], ['LOCK TIME', `${s.lockTime} S`], ['HYPER CHARGE', `${s.hyperCharge} S`]
    ].map(([k, v]) => `<span>${k}</span><b>${v}</b>`).join('');

    if (skipInputs) return;
    const group = (key, opts, label, current) => {
      const hint = OPTION_HINTS[key] && OPTION_HINTS[key][current];
      return `<div class="opt-group"><div class="opt-label"><span>${label}</span><span>${hint ? esc(hint) : ''}</span></div><div class="opt-grid">${opts.map((o) => `<button data-key="${key}" data-val="${o.id}" class="${String(o.id) === String(current) ? 'active' : ''}">${esc(o.name)}</button>`).join('')}</div></div>`;
    };
    $('h-tab-hull').innerHTML = ['wingStyle', 'wingtipStyle', 'hullDetail', 'finStyle', 'equipStyle'].map((k) => group(k, CONFIG_OPTIONS[k], OPTION_LABELS[k], cfg[k])).join('');

    const presetActive = (p) => p.primary === cfg.primaryColor && p.accent === cfg.accentColor && p.finish === cfg.materialFinish;
    const finishes = Object.entries(MATERIAL_FINISHES).map(([id, f]) => ({ id, name: f.name }));
    $('h-tab-paint').innerHTML =
      `<div class="opt-group"><div class="opt-label"><span>LIVERY PRESETS</span><span>${esc((PAINT_PRESETS.find(presetActive) || { name: 'CUSTOM' }).name.toUpperCase())}</span></div><div class="swatch-grid">${PAINT_PRESETS.map((p) =>
        `<button data-key="preset" data-val="${p.id}" title="${esc(p.name)}" class="${presetActive(p) ? 'active' : ''}" style="background:linear-gradient(135deg, ${p.primary} 0 55%, ${p.secondary} 55% 80%, ${p.accent} 80%)"></button>`).join('')}</div></div>` +
      `<div class="opt-group"><div class="opt-label"><span>CUSTOM COLOURS</span></div><div class="color-row">${[['primaryColor', 'HULL'], ['secondaryColor', 'TRIM'], ['accentColor', 'ACCENT'], ['canopyColor', 'CANOPY'], ['engineColor', 'ENGINE']]
        .map(([k, n]) => `<label><input type="color" data-color="${k}" value="${cfg[k]}">${n}</label>`).join('')}</div></div>` +
      group('materialFinish', finishes, 'MATERIAL FINISH', cfg.materialFinish) +
      group('decalPattern', CONFIG_OPTIONS.decalPattern, 'DECALS', cfg.decalPattern);

    $('h-tab-engines').innerHTML = group('engineType', CONFIG_OPTIONS.engineType, OPTION_LABELS.engineType, cfg.engineType) +
      group('exhaustType', CONFIG_OPTIONS.exhaustType, OPTION_LABELS.exhaustType, cfg.exhaustType) +
      `<div class="opt-group"><div class="opt-label"><span>EMISSION COLOUR</span></div><div class="emission-row">${CONFIG_OPTIONS.emissionColor.map((c) =>
        `<button data-key="engineColor" data-val="${c.id}" title="${esc(c.name)}" class="${c.id === cfg.engineColor ? 'active' : ''}" style="background:${c.id};box-shadow:0 0 10px ${c.id}"></button>`).join('')}</div></div>`;
  }

  // ---------- galaxy map ----------
  bindMap() {
    const g = this.game;
    $('m-jump').onclick = () => {
      g.audio.init();
      if (g.jump(this.mapSelected)) this.map.hide();
    };
    $('m-hangar').onclick = () => { g.audio.click(); g.enterHangar(); };
    $('m-back').onclick = () => { g.audio.click(); g.toTitle(); };
  }

  refreshMap() {
    const p = this.game.progress;
    if (!p.unlocked.includes(this.mapSelected)) this.mapSelected = p.current;
    // Point at the first available system that is not cleared yet.
    if (p.cleared[this.mapSelected]) {
      const next = p.unlocked.find((id) => !p.cleared[id]);
      if (next) this.mapSelected = next;
    }
    $('map-progress').textContent = `${Object.keys(p.cleared).length}/${STAR_SYSTEMS.length} SYSTEMS CLEARED // ${p.unlocked.length} CHARTED`;
    this.map.show(p, this.mapSelected);
    this.selectSystem(this.mapSelected);
  }

  selectSystem(id) {
    const p = this.game.progress;
    const sys = sysById(id);
    const camp = CAMPAIGN[id];
    const unlocked = p.unlocked.includes(id);
    const cleared = p.cleared[id];
    this.mapSelected = id;
    this.map.select(id);
    this.game.audio.click();
    $('m-code').textContent = sys.code;
    $('m-state').textContent = cleared ? 'CLEARED' : unlocked ? 'HOSTILES PRESENT' : 'LOCKED';
    $('m-state').style.color = cleared ? 'var(--emerald)' : unlocked ? 'var(--amber)' : 'var(--text-muted)';
    $('m-name').textContent = unlocked ? sys.name.toUpperCase() : 'UNCHARTED SYSTEM';
    $('m-star').textContent = unlocked ? sys.starClass : 'CLEAR A NEIGHBOURING SYSTEM TO CHART IT';
    $('m-desc').textContent = unlocked ? sys.description : '';
    const types = [...new Set(camp.waves.flatMap((w) => Object.keys(w)))].map((t) => ENEMY_TYPES[t].name).join(', ');
    $('m-stats').innerHTML = unlocked ? [
      ['DISTANCE', `${sys.distanceLY.toFixed(1)} LY`], ['THREAT LEVEL', `TIER ${camp.tier}`], ['WAVES', camp.waves.length], ['HOSTILES', types],
      ['BEST SCORE', cleared ? cleared.score.toLocaleString('en-US') : '--']
    ].map(([k, v]) => `<span>${k}</span><b>${v}</b>`).join('') : '';
    $('m-stars').innerHTML = unlocked ? starsHtml(cleared ? cleared.stars : 0) : '';
    const jump = $('m-jump');
    jump.disabled = !unlocked;
    jump.textContent = !unlocked ? 'LOCKED' : cleared ? 'REPLAY SECTOR' : 'ENGAGE HYPERDRIVE';
  }

  // ---------- pause / debrief / game over ----------
  bindCombatScreens() {
    const g = this.game;
    $('p-resume').onclick = () => g.setPaused(false);
    $('p-restart').onclick = () => { this.show(null); g.restartSector(); };
    $('p-settings').onclick = () => this.openSettings();
    $('p-controls').onclick = () => this.openOverlay('scr-controls');
    $('p-map').onclick = () => g.openMap();
    $('d-replay').onclick = () => g.jump(g.systemId);
    $('d-map').onclick = () => g.openMap();
    $('go-retry').onclick = () => g.restartSector();
    $('go-hangar').onclick = () => g.enterHangar();
    $('go-map').onclick = () => g.openMap();
  }

  refreshDebrief() {
    const r = this.game.result;
    if (!r) return;
    const mins = Math.floor(r.seconds / 60), secs = Math.round(r.seconds % 60);
    $('d-title').textContent = r.final ? 'CAMPAIGN COMPLETE' : 'SECTOR CLEARED';
    $('d-stars').innerHTML = starsHtml(r.stars);
    $('d-stats').innerHTML = [
      ['SYSTEM', r.system.name.toUpperCase()], ['SCORE', r.score.toLocaleString('en-US')], ['KILLS', r.kills],
      ['ACCURACY', `${Math.round(r.accuracy * 100)}%`], ['HULL REMAINING', `${Math.round(r.hullFraction * 100)}%`], ['TIME', `${mins}:${String(secs).padStart(2, '0')}`]
    ].map(([k, v]) => `<span>${k}</span><b>${v}</b>`).join('');
    $('d-unlock').textContent = r.unlocked.length ? `NEW SYSTEMS CHARTED: ${r.unlocked.map((id) => sysById(id).name.toUpperCase()).join(', ')}`
      : r.final ? 'THE AETHERIA NEBULA IS SECURE. EVERY SECTOR IS YOURS.' : '';
  }

  refreshGameover() {
    const r = this.game.result || { score: 0, kills: 0, system: sysById(this.game.systemId) };
    $('go-stats').innerHTML = [['SYSTEM', r.system.name.toUpperCase()], ['SCORE', r.score.toLocaleString('en-US')], ['KILLS', r.kills]]
      .map(([k, v]) => `<span>${k}</span><b>${v}</b>`).join('');
  }

  // ---------- settings ----------
  bindSettings() {
    const g = this.game;
    const st = g.settings;
    this.hud.showFps = !!st.showFps;
    $('perf').classList.toggle('hidden', !st.showFps);
    $('s-audio').onclick = () => { g.audio.init(); g.setAudio(!st.audio); this.refreshSettings(); };
    $('s-quality').onclick = (e) => { const b = e.target.closest('button'); if (b) { g.setQuality(b.dataset.q); this.refreshSettings(); } };
    $('s-sens').oninput = (e) => { st.sensitivity = Number(e.target.value); g.input.sensitivity = st.sensitivity; g.saveSettings(); };
    $('s-invert').onclick = () => { st.invertY = !st.invertY; g.saveSettings(); this.refreshSettings(); };
    $('s-fps').onclick = () => {
      st.showFps = !st.showFps; g.saveSettings();
      this.hud.showFps = st.showFps;
      $('perf').classList.toggle('hidden', !st.showFps);
      this.refreshSettings();
    };
    $('s-close').onclick = () => this.closeOverlay();
    $('c-close').onclick = () => this.closeOverlay();
  }

  openSettings() {
    this.refreshSettings();
    this.openOverlay('scr-settings');
  }

  refreshSettings() {
    const st = this.game.settings;
    const set = (id, on) => { $(id).classList.toggle('on', on); $(id).textContent = on ? 'ON' : 'OFF'; };
    set('s-audio', st.audio);
    set('s-invert', st.invertY);
    set('s-fps', !!st.showFps);
    $('s-sens').value = st.sensitivity;
    for (const b of $('s-quality').children) b.classList.toggle('active', b.dataset.q === st.quality);
  }

  // ---------- keyboard ----------
  bindKeys() {
    const g = this.game;
    addEventListener('keydown', (e) => {
      if (e.target && /INPUT|TEXTAREA/.test(e.target.tagName)) return;
      if (e.code === 'Escape') {
        if (this.overlay) { this.closeOverlay(); return; }
        if (g.mode === 'hyper') { g.abortJump(); return; }
        // With pointer lock the browser eats Esc and the game pauses on lock loss.
        if (g.mode === 'combat' && g.player.alive) g.setPaused(!g.paused);
        else if (g.mode === 'hangar' || g.mode === 'map') g.toTitle();
      } else if (e.code === 'Enter') {
        if (g.mode === 'hyper') g.skipJump();
        else if (g.paused) g.setPaused(false);
      } else if (e.code === 'KeyP' && g.mode === 'combat' && g.player.alive) g.setPaused(!g.paused);
    });
  }

  // ---------- touch ----------
  bindTouch() {
    const g = this.game;
    const t = g.input.touch;
    const stick = $('stick'), nub = $('nub');
    let id = null;
    const move = (e) => {
      const r = stick.getBoundingClientRect();
      const R = r.width / 2;
      let x = (e.clientX - r.left - R) / R, y = (e.clientY - r.top - R) / R;
      const l = Math.hypot(x, y);
      if (l > 1) { x /= l; y /= l; }
      t.stick.x = x; t.stick.y = y;
      nub.style.transform = `translate(${x * R * 0.6}px, ${y * R * 0.6}px)`;
    };
    stick.addEventListener('pointerdown', (e) => { id = e.pointerId; stick.setPointerCapture(id); move(e); });
    stick.addEventListener('pointermove', (e) => { if (e.pointerId === id) move(e); });
    const end = (e) => { if (e.pointerId !== id) return; id = null; t.stick.x = t.stick.y = 0; nub.style.transform = ''; };
    stick.addEventListener('pointerup', end);
    stick.addEventListener('pointercancel', end);
    const hold = (el, key) => {
      el.addEventListener('pointerdown', (e) => { e.preventDefault(); t[key] = true; el.classList.add('on'); g.audio.init(); });
      for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(ev, () => { t[key] = false; el.classList.remove('on'); });
    };
    hold($('t-fire'), 'fire');
    hold($('t-boost'), 'boost');
    $('t-missile').addEventListener('pointerdown', (e) => { e.preventDefault(); t.missile = true; });
    $('t-target').addEventListener('pointerdown', (e) => { e.preventDefault(); g.cycleTarget(); });
    $('t-pause').addEventListener('pointerdown', (e) => { e.preventDefault(); g.setPaused(true); });
  }
}

function randomConfig() {
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  const cls = pick(Object.values(SHIP_CLASSES));
  const paint = pick(PAINT_PRESETS);
  return {
    shipClass: cls.id,
    wingStyle: pick(CONFIG_OPTIONS.wingStyle).id,
    wingtipStyle: pick(CONFIG_OPTIONS.wingtipStyle).id,
    hullDetail: pick(CONFIG_OPTIONS.hullDetail).id,
    finStyle: pick(CONFIG_OPTIONS.finStyle).id,
    equipStyle: pick(CONFIG_OPTIONS.equipStyle).id,
    engineType: pick(CONFIG_OPTIONS.engineType).id,
    exhaustType: pick(CONFIG_OPTIONS.exhaustType).id,
    primaryColor: paint.primary, secondaryColor: paint.secondary, accentColor: paint.accent,
    engineColor: pick(CONFIG_OPTIONS.emissionColor).id, canopyColor: paint.canopy,
    materialFinish: paint.finish, decalPattern: Math.floor(Math.random() * 5)
  };
}

