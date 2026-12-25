// DOM panel refreshers: hangar, saved builds, top bar, flight scanner, galaxy details, ship systems, hyperspace checklist.
import { computeEffectiveStats, registrationFor, SHIP_CLASSES } from './ships.js';
import { STAR_SYSTEMS } from './systems-data.js';
import { THALASSA } from './universe.js';
import { HYPERSPACE_STAGES } from './hyperspace.js';
import { audio, state } from './core.js';
import { pushUndo, rebuildShip } from './state.js';
import { currentHangarView } from './ui.js';
import { HANGAR_LEGACY_DIST } from './camera.js';
import { keyLabel } from './input-bindings.js';

const esc = (v) => String(v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// Update Hangar UI Panels
export function updateHangarUI() {
  const cfg = state.shipConfig;
  const cls = SHIP_CLASSES[cfg.shipClass];
  document.getElementById('ship-name-input').value = cfg.shipName;
  document.getElementById('ship-lore-text').textContent = cls.lore;
  document.getElementById('ship-mass-badge').textContent = `${registrationFor(cfg).full} · MASS ${cls.mass}T`;
  document.querySelectorAll('[id^="opt-"] .opt-btn').forEach(b => {
    const key = b.closest('[id^="opt-"]')?.id.replace('opt-', '').replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    const allowed = cls.kit && key && cls.kit[key];
    const off = Array.isArray(allowed) && !allowed.includes(b.dataset.val);
    b.disabled = off; b.classList.toggle('kit-locked', off);
  });

  document.querySelectorAll('.ship-card').forEach(c => {
    c.classList.toggle('active', c.dataset.shipClass === cfg.shipClass);
  });

  const markActive = (containerId, val) => {
    const c = document.getElementById(containerId);
    if (!c) return;
    c.querySelectorAll('.opt-btn').forEach(b => {
      b.classList.toggle('active', String(b.dataset.val) === String(val));
    });
  };
  markActive('opt-wing-style', cfg.wingStyle);
  markActive('opt-wingtip-style', cfg.wingtipStyle);
  markActive('opt-hull-detail', cfg.hullDetail);
  markActive('opt-fin-style', cfg.finStyle);
  markActive('opt-equip-style', cfg.equipStyle);
  markActive('opt-engine-type', cfg.engineType);
  markActive('opt-exhaust-type', cfg.exhaustType);
  markActive('opt-emission-color', cfg.engineColor);
  markActive('opt-material-finish', cfg.materialFinish);
  markActive('opt-decal-style', cfg.decalPattern);

  document.getElementById('col-primary').value = cfg.primaryColor;
  document.getElementById('col-secondary').value = cfg.secondaryColor;
  document.getElementById('col-accent').value = cfg.accentColor;
  document.getElementById('col-engine').value = cfg.engineColor;
  document.getElementById('col-canopy').value = cfg.canopyColor;

  // Performance Stat Bars
  const stats = computeEffectiveStats(cfg, state.power);
  const statItems = [
    { label: 'MAX NORMAL VELOCITY', val: stats.maxSpeed + ' m/s', pct: Math.min(100, (stats.maxSpeed / 480) * 100) },
    { label: 'AFTERBURNER BOOST',   val: stats.boostSpeed + ' m/s', pct: Math.min(100, (stats.boostSpeed / 850) * 100) },
    { label: 'THRUST ACCELERATION', val: stats.accel + ' / 100', pct: stats.accel },
    { label: 'VECTOR MANEUVERABILITY', val: stats.maneuver + ' / 100', pct: stats.maneuver },
    { label: 'INERTIAL STABILITY',  val: stats.stability + ' / 100', pct: stats.stability },
    { label: 'HYPERDRIVE SPOOL TIME', val: stats.hyperCharge + ' s', pct: Math.max(15, 100 - (stats.hyperCharge / 6) * 100) },
    { label: 'REACTOR DRAW',        val: stats.energyUse + ' MW', pct: stats.energyUse }
  ];
  const statList = document.getElementById('hangar-stat-list');
  statList.innerHTML = statItems.map(s => `
      <div class="stat-row">
        <div class="stat-label-row"><span>${s.label}</span><span class="stat-val">${s.val}</span></div>
        <div class="stat-bar-track"><div class="stat-bar-fill" style="width:${s.pct}%"></div></div>
      </div>
    `).join('');

  updateTopBarUI();
  renderSavedBuildsList();
}

export function renderSavedBuildsList() {
  const list = document.getElementById('saved-builds-list');
  if (!list) return;
  list.innerHTML = '';
  state.savedBuilds.forEach((b, idx) => {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'module-card';
    row.innerHTML = `
        <div>
          <div class="mc-name">${esc(b.shipName)}</div>
          <div class="mc-sub">${esc(b.shipClass)}-class · ${esc(b.engineType)}</div>
        </div>
        <span class="panel-badge">LOAD</span>
      `;
    row.addEventListener('click', () => {
      pushUndo();
      state.shipConfig = JSON.parse(JSON.stringify(b));
      audio.playBeep(880, 0.06);
      rebuildShip();
    });
    list.appendChild(row);
  });
}

export function updateTopBarUI() {
  const cfg = state.shipConfig;
  document.getElementById('top-ship-subtitle').textContent = `${cfg.shipName} // ${cfg.shipClass}-CLASS`;
  const curSys = STAR_SYSTEMS.find(s => s.id === state.currentSystemId) || STAR_SYSTEMS[0];
  const tgtSys = STAR_SYSTEMS.find(s => s.id === state.targetSystemId) || STAR_SYSTEMS[1];
  document.getElementById('top-current-sys').textContent = curSys.name;
  document.getElementById('top-target-sys').textContent = tgtSys.name;
}

export function updateFlightScannerUI() {
  const curSys = STAR_SYSTEMS.find(s => s.id === state.currentSystemId) || STAR_SYSTEMS[0];
  document.getElementById('hud-sector-class').textContent = curSys.code;
  document.getElementById('hud-sector-desc').textContent = curSys.description;
  const list = document.getElementById('hud-celestial-list');
  const items = [...curSys.stars, ...curSys.planets];
  list.innerHTML = items.map(b => `
      <div class="body-row"><span>${esc(b.name)}</span><span>R ${/^Thalassa/.test(b.name) ? THALASSA.radiusKm : b.radius + '00'} km</span></div>
    `).join('');
}

export function updateGalaxyDetailsUI(sysId) {
  const sys = STAR_SYSTEMS.find(s => s.id === sysId) || STAR_SYSTEMS[0];
  const cur = STAR_SYSTEMS.find(s => s.id === state.currentSystemId) || STAR_SYSTEMS[0];
  const dist = sys.id === cur.id ? 0.0 : +(Math.hypot(sys.coords[0] - cur.coords[0], sys.coords[1] - cur.coords[1], sys.coords[2] - cur.coords[2]) * 0.12).toFixed(1);

  document.getElementById('gal-sys-code').textContent = sys.code;
  document.getElementById('gal-sys-name').textContent = sys.name;
  document.getElementById('gal-sys-star').textContent = sys.starClass;
  document.getElementById('gal-sys-desc').textContent = sys.description;
  document.getElementById('gal-sys-coords').textContent = `[${sys.coords.join(', ')}]`;
  document.getElementById('gal-sys-dist').textContent = `${dist} LIGHT YEARS`;
  document.getElementById('gal-sys-charge').textContent = `${sys.chargeTime} SECONDS`;

  const bodiesList = document.getElementById('gal-bodies-list');
  const allBodies = [...sys.stars.map(s => ({ ...s, tag: 'STAR' })), ...sys.planets.map(p => ({ ...p, tag: 'PLANET' }))];
  bodiesList.innerHTML = allBodies.map(b => `
      <div class="body-row"><span>${esc(b.name)}</span><span>${b.tag} · R ${b.radius * 100} km</span></div>
    `).join('');
}

// ---------------------------------------------------------------- ship systems: career power distribution
// The Ship Systems screen drives the career power pips (career/career.js shiftPower / balancePower), the same path as
// the flight strip and the 1-4 keys. The legacy percentage sliders (state.power) are gone; state.power stays balanced.
const CHANNELS = [
  { ch: 'eng', name: 'ENGINES', action: 'powerEng', effect: (e) => `Thrust \u00D7${e.thrustScale.toFixed(2)}` },
  { ch: 'sys', name: 'SYSTEMS', action: 'powerSys', effect: (e) => `Cooling \u00D7${e.heatDissMul.toFixed(2)}` },
  { ch: 'aux', name: 'AUX', action: 'powerAux', effect: (e) => (e.auxMode === 'SHD' ? `Shield +${e.shieldRegenPerS.toFixed(1)}/s` : `Sensors \u00D7${e.sensorMul.toFixed(2)}`) },
];
const PIPS = 4;
let careerHooked = null;
const careerApi = () => (typeof window !== 'undefined' && window.STELLARIS && window.STELLARIS.career) || null;

/** Wire the power buttons once (delegated); the rows themselves are rendered by updateSystemsUI. */
export function initSystemsPower() {
  const box = document.getElementById('sys-power');
  if (!box) return;
  box.addEventListener('click', (e) => {
    const api = careerApi(); if (!api) return;
    const b = e.target.closest('[data-pwr]');
    if (b) { api.shiftPower(b.dataset.pwr, Number(b.dataset.dir) || 1); audio.playBeep(820, 0.04); }
    else if (e.target.closest('#btn-balance-power')) { api.balancePower(); audio.playBeep(700, 0.05); }
    else return;
    refreshSystemsPower();
  });
}

function renderPower(api) {
  const box = document.getElementById('sys-power');
  if (!box) return null;
  if (!api) {
    box.innerHTML = '<p class="body-text">Power distribution is offline until the ship\'s career systems start.</p>';
    return null;
  }
  if (careerHooked !== api && api.onChange) { careerHooked = api; api.onChange(() => { if (state.mode === 'systems') refreshSystemsPower(); }); }
  const s = api.state, p = s.power, e = s.effects;
  const b = (state.settings && state.settings.bindings) || {};
  const key = (id) => ((b[id] && b[id][0]) ? keyLabel(b[id][0]) : '');
  const rows = CHANNELS.map((c) => {
    const n = p[c.ch] | 0, label = c.ch === 'aux' ? (e.auxMode === 'SHD' ? 'SHIELDS' : 'SENSORS') : c.name;
    const pips = '<b></b>'.repeat(n) + '<s></s>'.repeat(Math.max(0, PIPS - n));
    return `<div class="pwr-row">
      <span class="pwr-name">${label}${key(c.action) ? ` <kbd>${esc(key(c.action))}</kbd>` : ''}</span>
      <button type="button" class="icon-btn pwr-btn" data-pwr="${c.ch}" data-dir="-1" aria-label="Less power to ${label.toLowerCase()}"${n <= 0 ? ' disabled' : ''}>\u2212</button>
      <span class="pwr-pips" role="meter" aria-label="${label.toLowerCase()} power" aria-valuemin="0" aria-valuemax="${PIPS}" aria-valuenow="${n}" aria-valuetext="${n} of ${PIPS} pips">${pips}<em>${n}/${PIPS}</em></span>
      <button type="button" class="icon-btn pwr-btn" data-pwr="${c.ch}" data-dir="1" aria-label="More power to ${label.toLowerCase()}"${n >= PIPS ? ' disabled' : ''}>+</button>
      <span class="pwr-eff">${c.effect(e)}</span></div>`;
  }).join('');
  const bal = key('powerBalance');
  const html = rows + `<button class="icon-btn" id="btn-balance-power" type="button">BALANCE POWER${bal ? ` <kbd>${esc(bal)}</kbd>` : ''}</button>`;
  if (box.dataset.html !== html) { // unchanged rows keep their DOM (and keyboard focus)
    const f = document.activeElement, keep = f && box.contains(f) ? (f.id ? '#' + f.id : `[data-pwr="${f.dataset.pwr}"][data-dir="${f.dataset.dir}"]`) : null;
    box.innerHTML = html; box.dataset.html = html;
    if (keep) { const el = box.querySelector(keep); if (el && !el.disabled) el.focus(); else { const any = box.querySelector(`[data-pwr="${f.dataset.pwr}"]:not(:disabled)`); if (any) any.focus(); } }
  }
  return s;
}

/** Power rows and core telemetry only (called on every career change while the screen is open). */
function refreshSystemsPower() {
  const s = renderPower(careerApi());
  const e = s ? s.effects : { thrustScale: 1, heatDissMul: 1 };
  const txt = (id, t) => { const el = document.getElementById(id); if (el && el.textContent !== t) el.textContent = t; };
  txt('sys-reactor-output', s ? `${s.power.eng}/${s.power.sys}/${s.power.aux} PIPS` : 'OFFLINE');
  txt('sys-core-temp', `${Math.round(1180 + 300 * e.thrustScale / e.heatDissMul)} K`);
  txt('sys-shield-freq', s && s.shieldCap > 0 ? `${Math.round(s.shield)} / ${Math.round(s.shieldCap)}` : 'NOT FITTED');
  return s;
}

export function updateSystemsUI() {
  const cfg = state.shipConfig;
  const s = refreshSystemsPower();
  const p = s ? s.power : { eng: 2, sys: 2, aux: 2 };

  const modules = [
    { name: `PRIMARY PROPULSION // ${cfg.engineType.toUpperCase()}`, sub: `Exhaust Mode: ${cfg.exhaustType.toUpperCase()} // Power: ${p.eng}/${PIPS} pips`, cam: { yaw: Math.PI, pitch: 0.18, dist: 7.8 } },
    { name: `AERO-STRUCTURAL WINGS // ${cfg.wingStyle.toUpperCase()}`, sub: `Wingtips: ${cfg.wingtipStyle.toUpperCase()} // Armor: ${cfg.hullDetail.toUpperCase()}`, cam: { yaw: 1.35, pitch: 0.35, dist: 9.2 } },
    { name: `QUANTUM HYPERDRIVE CORE // MK-IX`, sub: `Systems power: ${p.sys}/${PIPS} pips // Target: ${state.targetSystemId}`, cam: { yaw: 2.35, pitch: 0.42, dist: 8.5 } },
    { name: `DEFLECTOR & AVIONICS // ${cfg.equipStyle.toUpperCase()}`, sub: `Aux power: ${p.aux}/${PIPS} pips`, cam: { yaw: 0.35, pitch: 0.25, dist: 8.8 } }
  ];

  const list = document.getElementById('sys-modules-list');
  list.innerHTML = '';
  modules.forEach((m, idx) => {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'module-card';
    card.innerHTML = `
        <div>
          <div class="mc-name">${esc(m.name)}</div>
          <div class="mc-sub">${esc(m.sub)}</div>
        </div>
        <span class="panel-badge">INSPECT</span>
      `;
    card.addEventListener('click', () => {
      state.hangarAutoRotate = false;
      state.orbitYaw = m.cam.yaw;
      state.orbitPitch = m.cam.pitch;
      const v = currentHangarView(); // the inspection angles were tuned at the legacy 10.5 orbit; keep the ratio
      state.orbitDist = v ? m.cam.dist * v.orbit / HANGAR_LEGACY_DIST : m.cam.dist;
      audio.playBeep(820, 0.05);
    });
    list.appendChild(card);
  });
}

export function updateHyperspaceChecklistUI() {
  const box = document.getElementById('hs-stage-checklist');
  if (!box) return;
  box.innerHTML = HYPERSPACE_STAGES.map(st => {
    const active = state.hsStage === st.id;
    const done = state.hsStage > st.id;
    const mark = done ? '\u2713' : (active ? '\u25B8' : '\u25CB');
    return `<div class="ck${done ? ' done' : active ? ' now' : ''}">${mark} ${st.title}</div>`;
  }).join('');
  document.getElementById('hs-panel-state').textContent = state.hsStage === 0 ? 'READY' : `STAGE ${state.hsStage}/8`;
}
