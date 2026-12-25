// Career DOM: the Kestrel Relay launcher in the hangar, the relay modal (tabs from ui-tabs.js), the flight systems
// strip (power pips, shield, heat, hull, component states, contract line), ownership tags on the hangar's ship cards,
// and the power keys (1 ENG, 2 SYS, 3 SHD/SNS, 4 balance). Injects its own stylesheet; touches no game file.
import * as career from './career.js';
import { conditionState } from './systems.js';
import { esc, cr, renderContracts, renderOutfit, renderShipyard, renderServices, renderPilot } from './ui-tabs.js';
import { resolveShipConfig } from '../game/ships.js';
import * as eco from '../gameplay/economy.js';
import { keyLabel } from '../game/input-bindings.js';

const TABS = [['contracts', 'Contracts'], ['outfit', 'Outfitting'], ['shipyard', 'Shipyard'], ['services', 'Services'], ['pilot', 'Pilot']];
const U = { S: null, root: null, modal: null, body: null, tab: 'contracts', hash: '', strip: null, launcher: null, toastEl: null, lastToast: 0 };
const el = (tag, attrs = {}, html = '') => { const e = document.createElement(tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); e.innerHTML = html; return e; };

function injectCss() {
  if (document.querySelector('link[data-career-css]')) return;
  const l = el('link', { rel: 'stylesheet', href: '/css/career.css', 'data-career-css': '' });
  document.head.appendChild(l);
}

const isHangar = () => U.S.state.mode === 'hangar' || U.S.state.mode === 'systems';
const isFlight = () => U.S.state.mode === 'flight';

// ---------------------------------------------------------------- modal
export function openRelay(tab) {
  if (tab) U.tab = tab;
  U.modal.classList.add('open'); U.modal.setAttribute('aria-hidden', 'false');
  const k = U.S.state.keys; if (k) for (const c in k) k[c] = false; // nothing stays held under the dialog
  U.hash = ''; renderModal(true);
  const first = U.modal.querySelector('.cr-tabs button.active'); if (first) first.focus();
}
export function closeRelay() { U.modal.classList.remove('open'); U.modal.setAttribute('aria-hidden', 'true'); }
const relayOpen = () => U.modal.classList.contains('open');

function ctx() {
  const api = U.S.career, summary = api.state, site = api.serviceSite();
  const m = U.S.missions;
  return {
    summary, profile: career.internals.profile, site, quotes: api.quotes(), board: api.board(),
    missions: m && m.progress ? m.progress.data.done : null, inHangar: isHangar(),
    journey: !!(U.S.journey && typeof U.S.journey.start === 'function'),
  };
}

function renderModal(force = false) {
  if (!relayOpen()) return;
  const c = ctx(), s = c.summary;
  const hash = JSON.stringify([U.tab, s.credits, s.xp, s.run && s.run.progress, s.modules, s.inventory, s.ownedShips, s.activeShip, s.hull, s.fuel, s.condition, !!c.site, c.board.map((b) => b.status), s.lastEvent && s.lastEvent.title]);
  if (!force && hash === U.hash) return;
  U.hash = hash;
  U.modal.querySelector('.cr-head-stats').innerHTML = `<b>${cr(s.credits)}</b> · ${esc(s.rank)} · ${s.xp.toLocaleString('en-US')} XP${s.testFlight ? ' · <span class="cr-tag bad">TEST FLIGHT</span>' : ''}`;
  U.modal.querySelector('.cr-head-where').textContent = c.site ? c.site.name : 'In flight: no services';
  for (const b of U.modal.querySelectorAll('.cr-tabs button')) { const on = b.dataset.tab === U.tab; b.classList.toggle('active', on); b.setAttribute('aria-selected', on ? 'true' : 'false'); }
  const R = { contracts: renderContracts, outfit: renderOutfit, shipyard: renderShipyard, services: renderServices, pilot: renderPilot }[U.tab];
  const scroll = U.body.scrollTop;
  U.body.innerHTML = R(c);
  U.body.scrollTop = scroll;
}

function msg(text, bad = false) { career.internals.toast = { text, tone: bad ? 'bad' : 'good', at: Date.now() }; showToast(); }

function act(name, arg) {
  const api = U.S.career;
  const done = (r, ok) => { if (r && r.ok === false) msg(r.error, true); else if (ok) msg(ok); U.hash = ''; renderModal(true); };
  switch (name) {
    case 'accept': return done(api.accept(arg));
    case 'abandon': return done(api.abandon(), 'Contract abandoned (-2 reputation)');
    case 'mission': closeRelay(); if (U.S.missions && U.S.missions.openBrief) U.S.missions.openBrief(arg); return;
    case 'journey': closeRelay(); try { U.S.journey.start(); } catch (e) { console.error('[career] journey start', e); } return;
    case 'buy': return done(api.buyModule(arg), `${eco.moduleById(arg).name} fitted`);
    case 'install': return done(api.installModule(arg), 'Module fitted');
    case 'remove': return done(api.removeModule(arg), 'Module moved to storage');
    case 'sell': return done(api.sellModule(arg), 'Module sold');
    case 'buyship': return done(api.buyShip(arg), `${arg} is yours`);
    case 'fly': return done(flyShip(arg), `${arg} selected`);
    case 'repair': { const r = api.repair(); return done(r, r.ok ? `Repaired for ${cr(r.cost)}` : ''); }
    case 'refuel': { const r = api.refuel(); return done(r, r.ok ? `Refuelled for ${cr(r.cost)}` : ''); }
    case 'export': { const t = U.body.querySelector('#cr-save-text'); t.value = api.exportText(); t.select(); return; }
    case 'copy': { const t = U.body.querySelector('#cr-save-text'); if (!t.value) t.value = api.exportText(); t.select(); try { navigator.clipboard.writeText(t.value); setSaveMsg('Copied'); } catch (e) { setSaveMsg('Select the text and copy it'); } return; }
    case 'import': {
      const t = U.body.querySelector('#cr-save-text'), r = api.importText(t.value);
      if (!r.ok) return setSaveMsg(`Import failed: ${r.error}. Nothing changed.`);
      setSaveMsg(`Imported${r.repaired.length ? ` (repaired: ${r.repaired.join(', ')})` : ''}. The previous save is kept as a backup.`);
      U.hash = ''; const keep = t.value; renderModal(true); const t2 = U.body.querySelector('#cr-save-text'); if (t2) t2.value = keep; return;
    }
    default: return undefined;
  }
}
function setSaveMsg(t) { const m = U.body.querySelector('#cr-save-msg'); if (m) m.textContent = t; }

/** Switch the hangar to an owned ship class (its livery defaults), as the fleet registry would. */
function flyShip(id) {
  if (!isHangar()) return { ok: false, error: 'change ships in the hangar' };
  if (!career.internals.profile.ships[id]) return { ok: false, error: 'not owned' };
  const st = U.S.state, name = st.shipConfig.shipName;
  const cfg = { ...resolveShipConfig({ shipClass: id }), shipName: name };
  for (const k of Object.keys(st.shipConfig)) delete st.shipConfig[k];
  Object.assign(st.shipConfig, cfg);
  U.S.rebuildShip();
  return { ok: true };
}

function buildModal() {
  const m = el('div', { id: 'cr-modal', class: 'modal interactive cr-modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'cr-title', 'aria-hidden': 'true' });
  m.innerHTML = `<div class="modal-box cr-box">
    <div class="cr-head"><div><h2 class="screen-title" id="cr-title">KESTREL RELAY</h2><div class="cr-head-where"></div></div>
      <div class="cr-head-stats"></div><button class="icon-btn" data-close>CLOSE <kbd>ESC</kbd></button></div>
    <nav class="cr-tabs" role="tablist">${TABS.map(([id, l]) => `<button class="icon-btn" role="tab" data-tab="${id}">${l}</button>`).join('')}</nav>
    <div class="cr-body" role="tabpanel"></div></div>`;
  U.body = m.querySelector('.cr-body');
  m.addEventListener('click', (e) => {
    if (e.target === m || e.target.closest('[data-close]')) return closeRelay();
    const t = e.target.closest('[data-tab]'); if (t) { U.tab = t.dataset.tab; U.hash = ''; return renderModal(true); }
    const b = e.target.closest('[data-act]'); if (b && !b.disabled) act(b.dataset.act, b.dataset.arg);
  });
  return m;
}

// ---------------------------------------------------------------- hangar launcher and ship card tags
function buildLauncher() {
  const b = el('button', { id: 'cr-launcher', class: 'cr-launcher interactive', type: 'button', title: 'Contracts, outfitting, shipyard and services' });
  b.addEventListener('click', () => openRelay());
  return b;
}
/** Where the fleet registry is a fixed side panel, the launcher sits at its top (it overlapped the panel heading when it
 *  floated); where the registry is a drawer, the launcher floats top-left over the hangar view. */
const DRAWER_QUERY = '(max-width: 900px), (max-height: 560px)';
function placeLauncher() {
  const fleet = document.getElementById('hangar-fleet');
  let drawers = true;
  try { drawers = window.matchMedia(DRAWER_QUERY).matches; } catch (e) { /* old browsers: float */ }
  const inPanel = !!fleet && !drawers;
  if (inPanel && U.launcher.parentElement !== fleet) fleet.prepend(U.launcher);
  else if (!inPanel && U.launcher.parentElement !== U.root) U.root.prepend(U.launcher);
  U.launcher.classList.toggle('in-panel', inPanel);
}
function renderLauncher(s) {
  U.launcher.style.display = isHangar() ? '' : 'none';
  U.launcher.innerHTML = `<span class="cr-l-title">KESTREL RELAY</span><span class="cr-l-sub">${cr(s.credits)} · ${esc(s.rank)}${s.run ? ' · CONTRACT' : ''}</span>${s.testFlight ? '<span class="cr-l-tf">TEST FLIGHT</span>' : ''}`;
}
function tagShipCards(s) {
  for (const card of document.querySelectorAll('#ship-class-grid [data-ship-class]')) {
    const id = card.dataset.shipClass, own = s.ownedShips.includes(id);
    let t = card.querySelector('.cr-own'); if (!t) { t = el('span', { class: 'cr-own' }); card.appendChild(t); }
    const label = own ? 'OWNED' : cr(eco.SHIPS[id] ? eco.SHIPS[id].price : 0);
    if (t.textContent !== label) { t.textContent = label; t.classList.toggle('own', own); }
  }
}

// ---------------------------------------------------------------- flight strip
function buildStrip() {
  const d = el('div', { id: 'cr-strip', class: 'cr-strip interactive', 'aria-label': 'Ship systems' });
  d.innerHTML = `<div class="cr-pips"></div><div class="cr-gauges"></div><div class="cr-comps"></div><div class="cr-run"></div><div class="cr-svc-row"></div>`;
  d.addEventListener('click', (e) => {
    const p = e.target.closest('[data-pip]'); if (p) { U.S.career.shiftPower(p.dataset.pip, 1); renderStrip(); return; }
    if (e.target.closest('[data-balance]')) { U.S.career.balancePower(); renderStrip(); return; }
    if (e.target.closest('[data-services]')) openRelay('services');
  });
  return d;
}
/** Current key for a power action (Settings > Controls can rebind 1-4). */
function powerKey(id) {
  const b = U.S.state.settings && U.S.state.settings.bindings, c = b && b[id] && b[id][0];
  return c ? keyLabel(c) : '';
}
const pipRow = (ch, label, n, key) => `<button class="cr-pip" data-pip="${ch}" title="${label}${key ? ': press ' + esc(key) : ''}" aria-label="${label} power ${n} of 4${key ? ', key ' + esc(key) : ''}"><span>${label}</span><i>${'<b></b>'.repeat(n)}${'<s></s>'.repeat(4 - n)}</i>${key ? `<kbd>${esc(key)}</kbd>` : ''}</button>`;
const gauge = (label, f, cls) => `<div class="cr-g ${cls}"><span>${label}</span><i><b style="width:${Math.round(Math.max(0, Math.min(1, f)) * 100)}%"></b></i><em>${Math.round(f * 100)}%</em></div>`;

function renderStrip() {
  const run = U.S.missions && U.S.missions.run, training = !!(run && run.m && run.m.id === 'm1');
  const covered = document.documentElement.classList.contains('menu-open') || !!document.querySelector('.modal.open, .ms-modal.open');
  // Power and heat are not taught until after First Light, and the panel never sits over the menu or a dialog.
  const show = isFlight() && U.S.state.flight && U.S.state.flight.active && !(U.S.state.flight.camera && U.S.state.flight.camera.hudHidden) && !training && !covered;
  U.strip.style.display = show ? '' : 'none';
  if (!show) return;
  // The journey's objective panel shares the top-right corner, so stack below it while it shows.
  const jr = document.querySelector('.jr-strip'), jrBox = jr && jr.offsetParent ? jr.getBoundingClientRect() : null;
  U.strip.style.top = jrBox && jrBox.height ? Math.round(jrBox.bottom + 8) + 'px' : '';
  const s = U.S.career.state, sim = U.S.sim, T = U.S.state.flight.telemetry, e = s.effects;
  const bal = powerKey('powerBalance');
  U.strip.querySelector('.cr-pips').innerHTML = pipRow('eng', 'ENG', s.power.eng, powerKey('powerEng')) + pipRow('sys', 'SYS', s.power.sys, powerKey('powerSys')) + pipRow('aux', e.auxMode, s.power.aux, powerKey('powerAux'))
    + `<button class="cr-bal" data-balance title="Balance power${bal ? ': press ' + esc(bal) : ''}">BAL${bal ? ` <kbd>${esc(bal)}</kbd>` : ''}</button>`;
  const heat = T ? T.heat / 100 : 0, hull = sim ? sim.state.hull / sim.state.hullMax : s.hull;
  U.strip.querySelector('.cr-gauges').innerHTML = (s.shieldCap > 0 ? gauge('SHD', s.shield / s.shieldCap, 'shd') : '') + gauge('HEAT', heat, heat > 0.85 ? 'bad' : heat > 0.6 ? 'warn' : '') + gauge('HULL', hull, hull < 0.25 ? 'bad' : hull < 0.6 ? 'warn' : 'ok')
    + `<div class="cr-thr">THR ×${e.thrustScale.toFixed(2)} · COOL ×${e.heatDissMul.toFixed(2)}${s.testFlight ? ' · TEST FLIGHT' : ''}</div>`;
  const comps = Object.entries(s.condition).filter(([, c]) => c < 75).map(([k, c]) => {
    const m = eco.moduleById(k); return `<span class="cr-cond c-${conditionState(c)}">${esc(m ? m.name.replace(/ I+$/, '') : k.toUpperCase())} ${conditionState(c)}</span>`;
  }).join('');
  U.strip.querySelector('.cr-comps').innerHTML = comps;
  U.strip.querySelector('.cr-run').innerHTML = s.run ? `<b>${esc(s.run.title)}</b><span>${esc(s.run.progress || '')}</span>${s.run.integrity < 1 ? `<span>Cargo ${Math.round(s.run.integrity * 100)}%</span>` : ''}` : '';
  const site = U.S.career.serviceSite();
  U.strip.querySelector('.cr-svc-row').innerHTML = site ? `<button class="icon-btn cr-btn primary" data-services>Services: ${esc(site.name)}</button>` : '';
}

function showToast() {
  const t = career.internals.toast; if (!t || t.at === U.lastToast) return;
  U.lastToast = t.at;
  U.toastEl.textContent = t.text; U.toastEl.className = `cr-toast show ${t.tone}`;
  clearTimeout(U.toastTimer); U.toastTimer = setTimeout(() => { U.toastEl.className = 'cr-toast'; }, 3200);
}

// ---------------------------------------------------------------- keys
function onKey(e) {
  if (relayOpen()) {
    if (e.code === 'Escape') { closeRelay(); e.stopImmediatePropagation(); e.preventDefault(); return; }
    e.stopImmediatePropagation(); // flight and mission keys stay off under the dialog (typing still works)
    return;
  }
  const tag = (e.target && e.target.tagName) || '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
  if (!isFlight() || document.querySelector('.modal.open') || document.documentElement.classList.contains('menu-open')) return;
  const api = U.S.career;
  if (e.code === 'Digit1') api.shiftPower('eng', 1);
  else if (e.code === 'Digit2') api.shiftPower('sys', 1);
  else if (e.code === 'Digit3') api.shiftPower('aux', 1);
  else if (e.code === 'Digit4') api.balancePower();
  else return;
  if (U.S.audio && U.S.audio.cue) try { U.S.audio.cue('uiClick'); } catch (err) { /* audio optional */ }
  renderStrip();
}

export function initCareerUI(S) {
  if (U.root) return;
  U.S = S;
  injectCss();
  U.root = el('div', { id: 'cr-root' });
  U.modal = buildModal(); U.launcher = buildLauncher(); U.strip = buildStrip();
  U.toastEl = el('div', { class: 'cr-toast', role: 'status', 'aria-live': 'polite' });
  U.root.append(U.launcher, U.strip, U.toastEl);
  document.body.append(U.root, U.modal);
  window.addEventListener('keydown', onKey, true);
  placeLauncher();
  try { window.matchMedia(DRAWER_QUERY).addEventListener('change', placeLauncher); } catch (e) { window.addEventListener('resize', placeLauncher); }
  const refresh = (why) => {
    const s = S.career.state;
    renderLauncher(s); tagShipCards(s); renderStrip(); showToast();
    if (relayOpen() && U.tab !== 'pilot') renderModal(why !== 'tick');
  };
  career.onChange(refresh);
  refresh('init');
}
