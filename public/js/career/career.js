// Career runtime: owns the profile in memory, applies ships systems to the live sim each frame (through hooks.update),
// pays rewards through economy.claimReward, runs non-campaign contracts, persists the save, and publishes
// window.STELLARIS.career. DOM lives in ui.js; this module only calls `onChange` listeners.
import * as eco from '../gameplay/economy.js';
import { AZURE_APPROACH_CONTRACT } from '../gameplay/contracts.js';
import { setLoadout, withLoadout } from '../sim/index.js';
import { loadCareer, saveCareer, exportCareer, importCareer, BACKUP_KEY, CAREER_KEY, CAMPAIGN_MISSIONS, normalizePower, validateShip } from './save.js';
import * as sys from './systems.js';
import * as runs from './runs.js';

const G0 = 9.80665;
const C = {
  S: null, storage: null, profile: null, load: null, listeners: new Set(),
  sim: null, params: null, baseDiss: 0, loadKey: '', lastHull: 0, shield: 0, shieldCap: 0,
  run: null, lastEvent: null, board: null, boardKey: '', saveT: 0, dirty: false, pollT: 0, uiT: 0, toast: null,
  seed: 1, effects: null, hullHit: 0,
};

// ---------------------------------------------------------------- profile helpers
const P = () => C.profile;
const rankIndex = () => eco.rankIndexForXp(P().xp);
function setProfile(p, why) { C.profile = p; C.dirty = true; emit(why); }
function emit(why) { for (const f of C.listeners) { try { f(why); } catch (e) { console.error('[career] listener', e); } } }
function say(text, tone = 'info') { C.toast = { text, tone, at: Date.now() }; emit('toast'); }

function persist(force = false) {
  if (!C.storage || (!C.dirty && !force)) return false;
  syncShipFromSim();
  C.profile.run = C.run ? { ...C.run } : null;
  const ok = saveCareer(C.storage, C.profile);
  if (ok) C.dirty = false;
  return ok;
}

function activeClass() { const s = C.S && C.S.state; return (s && s.shipConfig && s.shipConfig.shipClass) || 'NOVA'; }
const owned = (cls = activeClass()) => !!P().ships[cls];
const shipRec = (cls = activeClass()) => P().ships[cls] || null;

/** Derived sim parameters of a ship with its fitted modules (for prices when no sim is live). */
function paramsFor(cls) {
  const ship = shipRec(cls);
  try { return withLoadout(cls, ship ? sys.loadoutFor(ship) : {}); } catch (e) { return null; }
}

// ---------------------------------------------------------------- the live sim
function cargoKg() { return C.run ? runs.cargoKgOf(C.run.contract) : 0; }

function loadoutNow(cls) {
  const ship = shipRec(cls);
  const lo = ship ? sys.loadoutFor(ship, cargoKg()) : { modules: [], cargoKg: cargoKg() };
  return lo;
}

/** Apply modules and cargo to the sim (only when they change), keeping hull and fuel fractions; restores the save on a new sim. */
function applyShip(sim, fresh) {
  const cls = activeClass(), lo = loadoutNow(cls);
  const ext = !fresh && C.params && sim.params !== C.params ? sim.params.cargoKg || 0 : 0; // someone else set cargo (e.g. the journey)
  if (ext > lo.cargoKg) lo.cargoKg = ext;
  const key = `${cls}|${lo.modules.join(',')}|${lo.cargoKg}`;
  if (!fresh && key === C.loadKey && sim.params === C.params) return;
  const st = sim.state, hullFrac = st.hullMax > 0 ? st.hull / st.hullMax : 1;
  const fuelFrac = sim.params.fuelCapKg > 0 ? st.fuelKg / sim.params.fuelCapKg : 1;
  setLoadout(sim, lo);
  st.hullMax = sim.params.hull;
  const ship = shipRec(cls);
  if (fresh && ship) { st.hull = ship.hull * st.hullMax; st.fuelKg = ship.fuel * sim.params.fuelCapKg; }
  else { st.hull = hullFrac * st.hullMax; st.fuelKg = fuelFrac * sim.params.fuelCapKg; }
  C.params = sim.params; C.baseDiss = sim.params.heatDissipation; C.loadKey = key;
  C.lastHull = st.hull;
  if (fresh) { C.shieldCap = shieldCap(cls); C.shield = C.shieldCap; }
}

function shieldCap(cls) { const ship = shipRec(cls); return ship ? sys.careerStats(cls, ship).shield : 0; }

/** Mirror hull and fuel fractions of the live sim into the owned ship record. */
function syncShipFromSim() {
  const sim = C.sim, ship = shipRec();
  if (!sim || !ship || C.sim !== (C.S && C.S.sim) || sim.params.classId !== activeClass()) return;
  const st = sim.state;
  ship.hull = st.hullMax > 0 ? Math.max(0, Math.min(1, st.hull / st.hullMax)) : 1;
  ship.fuel = sim.params.fuelCapKg > 0 ? Math.max(0, Math.min(1, st.fuelKg / sim.params.fuelCapKg)) : 1;
}

function flightFrame(dt) {
  const S = C.S, sim = S.sim, fl = S.state.flight;
  if (!sim || !fl || !fl.active) return;
  const fresh = sim !== C.sim;
  if (fresh) { C.sim = sim; C.params = null; }
  applyShip(sim, fresh);
  const ship = shipRec();
  const cond = ship ? ship.cond : {};
  C.effects = sys.powerEffects(P().power, cond, C.shieldCap);
  sim.ctx.thrustScale = C.effects.thrustScale;
  sim.params.heatDissipation = C.baseDiss * C.effects.heatDissMul;
  // hull loss: the shield takes it first; what gets through wears components
  const st = sim.state;
  C.hullHit = 0;
  if (st.hull < C.lastHull - 1e-6) {
    const a = sys.absorbWithShield(C.shield, C.lastHull - st.hull);
    C.shield = a.shield; st.hull = Math.min(st.hullMax, st.hull + a.absorbed);
    const pct = a.through / st.hullMax * 100;
    C.hullHit = pct;
    if (ship && pct > 0.05) {
      C.seed++;
      const before = sys.simModulesFor(ship.modules, ship.cond).join();
      ship.cond = sys.applyHullDamage(ship.cond, ship.modules, pct, C.seed);
      C.dirty = true;
      if (sys.simModulesFor(ship.modules, ship.cond).join() !== before) say('Module damage: performance reduced', 'warn');
    }
  }
  if (ship && st.heat > 100) { ship.cond = sys.applyHeatDamage(ship.cond, ship.modules, st.heat, dt); C.dirty = true; }
  C.shield = Math.min(C.shieldCap, C.shield + C.effects.shieldRegenPerS * dt);
  C.lastHull = st.hull;
}

// ---------------------------------------------------------------- station services
/** Where the ship can buy repairs, fuel and outfitting right now, or null. */
export function serviceSite() {
  const S = C.S; if (!S) return null;
  const mode = S.state.mode;
  if (mode === 'hangar' || mode === 'systems') return { kind: 'hangar', name: 'Kestrel Relay hangar' };
  const fl = S.state.flight, T = fl && fl.telemetry;
  if (!fl || !fl.active || !T) return null;
  if (T.landed && T.onPad && fl.derived.landing) return { kind: 'pad', name: fl.derived.landing.padName };
  const d = dockInfo();
  if (d && d.distM < 60 && d.speed < 2) return { kind: 'dock', name: d.name };
  return null;
}

/** Nearest docking port of a station in this system: { station, name, distM, speed }. */
function dockInfo() {
  const S = C.S, sys3 = S.system, st = sys3 && sys3.userData && sys3.userData.stations;
  const T = S.state.flight && S.state.flight.telemetry; if (!st || !T) return null;
  const P0 = S.state.shipPos; let best = null;
  for (const k in st) {
    const s = st[k], g = s.group.position;
    const rx = (P0.x - g.x) * 100, ry = (P0.y - g.y) * 100, rz = (P0.z - g.z) * 100;
    const bay = s.bay; // inside the station's own bay counts as docked (the launch berth at Kestrel)
    if (bay && Math.abs(rx) < bay.halfW && Math.abs(ry) < bay.halfH && Math.abs(rz) < bay.halfD) return { station: k, name: s.name, distM: 0, speed: T.speedAbs, bay: true };
    for (const port of s.ports || []) {
      const d = Math.hypot(rx - port.dock[0], ry - port.dock[1], rz - port.dock[2]);
      if (!best || d < best.distM) best = { station: k, name: s.name, distM: d, speed: T.speedAbs };
    }
  }
  return best;
}

function liveHullMax(cls) { const sim = C.S && C.S.sim; return sim && sim.params.classId === cls && C.sim === sim ? sim.state.hullMax : (paramsFor(cls) || { hull: 100 }).hull; }
function liveFuelCap(cls) { const sim = C.S && C.S.sim; return sim && sim.params.classId === cls && C.sim === sim ? sim.params.fuelCapKg : (paramsFor(cls) || { fuelCapKg: 0 }).fuelCapKg; }

export function quotes(cls = activeClass()) {
  syncShipFromSim();
  const ship = shipRec(cls); if (!ship) return { repair: { total: 0, hull: 0, parts: 0 }, refuel: { kg: 0, total: 0 } };
  return { repair: sys.repairQuote(ship, liveHullMax(cls)), refuel: sys.refuelQuote(ship.fuel, liveFuelCap(cls)) };
}

function needSite() { const s = serviceSite(); return s ? null : 'station services need you docked, landed on a pad or in the hangar'; }

export function repair() {
  const err = needSite(); if (err) return { ok: false, error: err };
  if (!owned()) return { ok: false, error: 'test flight: this ship is not yours to repair' };
  const q = quotes().repair; if (!q.total) return { ok: true, cost: 0 };
  if (P().credits < q.total) return { ok: false, error: `repair costs ${q.total} CR` };
  const ship = shipRec();
  ship.hull = 1; for (const k of Object.keys(ship.cond)) ship.cond[k] = 100;
  const p = { ...P(), credits: P().credits - q.total, stats: { ...P().stats, repairsCr: P().stats.repairsCr + q.total } };
  setProfile(p, 'repair');
  if (C.S.sim) { C.S.repair(); C.lastHull = C.S.sim.state.hullMax; C.loadKey = ''; }
  log({ key: 'service:repair', title: 'Repairs', credits: -q.total, xp: 0 });
  persist(true);
  return { ok: true, cost: q.total };
}

export function refuel() {
  const err = needSite(); if (err) return { ok: false, error: err };
  if (!owned()) return { ok: false, error: 'test flight: refuel is on the house' };
  const q = quotes().refuel; if (!q.total) return { ok: true, cost: 0 };
  if (P().credits < q.total) return { ok: false, error: `fuel costs ${q.total} CR` };
  shipRec().fuel = 1;
  setProfile({ ...P(), credits: P().credits - q.total, stats: { ...P().stats, fuelCr: P().stats.fuelCr + q.total } }, 'refuel');
  const sim = C.S.sim; if (sim) sim.state.fuelKg = sim.params.fuelCapKg;
  log({ key: 'service:fuel', title: `Fuel ${q.kg} kg`, credits: -q.total, xp: 0 });
  persist(true);
  return { ok: true, cost: q.total };
}

// ---------------------------------------------------------------- economy
function log(h) { const p = P(); p.history = [...p.history, { ...h, at: Date.now() }].slice(-60); }

/** Pay `payout` once under `key` (economy.claimReward). Returns { granted, credits, xp }. */
export function claim(key, payout, title = key) {
  const r = eco.claimReward(P(), key, payout);
  if (!r.granted) return { granted: false, credits: 0, xp: 0 };
  const before = P(), rankBefore = rankIndex();
  setProfile(r.profile, 'reward');
  const credits = r.profile.credits - before.credits, xp = r.profile.xp - before.xp;
  log({ key, title, credits, xp });
  if (rankIndex() > rankBefore) say(`Promoted: ${eco.RANKS[rankIndex()].name}`, 'good');
  return { granted: true, credits, xp };
}

function payParts(parts) {
  let credits = 0, xp = 0; const paid = [];
  for (const pt of parts) { const r = claim(pt.key, { credits: pt.credits, xp: pt.xp, rep: pt.rep }, pt.label); if (r.granted) { credits += r.credits; xp += r.xp; paid.push(pt.label); } }
  return { credits, xp, paid };
}

/** Pay a contract: the flagship or one from today's board / the active run. grade adds the landing bonus. */
export function award(contractId, grade = null, extra = {}) {
  if (!owned()) return { granted: false, reason: 'test-flight', credits: 0, xp: 0 };
  const c = contractId === AZURE_APPROACH_CONTRACT.id ? AZURE_APPROACH_CONTRACT : findContract(contractId);
  if (!c) return { granted: false, reason: 'unknown contract', credits: 0, xp: 0 };
  const parts = [{ key: `contract:${c.id}`, label: c.title, credits: c.reward.credits, xp: c.reward.xp, rep: c.reward.rep }];
  const g = typeof grade === 'string' ? grade.toUpperCase() : null;
  if (g && eco.GRADE_BONUS[g] !== undefined) {
    const lr = eco.landingReward(c.reward.credits, g, extra.cargoIntegrity == null ? 1 : extra.cargoIntegrity);
    parts.push({ key: `landing:${c.id}`, label: `Landing grade ${g}`, credits: lr.credits, xp: lr.xp });
  }
  for (const id of extra.objectives || []) { const o = (c.optionalObjectives || []).find((x) => x.id === id); if (o) parts.push({ key: `contract:${c.id}:${o.id}`, label: o.text, credits: o.bonus, xp: 0 }); }
  const r = payParts(parts);
  if (r.paid.length) bumpDone();
  persist(true);
  return { granted: r.paid.length > 0, ...r };
}
function bumpDone() { const p = P(); setProfile({ ...p, stats: { ...p.stats, contractsDone: p.stats.contractsDone + 1 } }, 'contract'); }

export const canAfford = (n) => Number.isFinite(Number(n)) && Number(n) >= 0 && P().credits >= Number(n);
export function spend(n, reason = 'purchase') {
  const v = Math.round(Number(n));
  if (!Number.isFinite(v) || v < 0 || !canAfford(v)) return false;
  setProfile({ ...P(), credits: P().credits - v }, 'spend');
  log({ key: `spend:${reason}`, title: reason, credits: -v, xp: 0 });
  persist(true);
  return true;
}

function result(r, what) {
  if (!r.ok) return { ok: false, error: r.error };
  setProfile(r.profile, what); C.loadKey = ''; persist(true);
  return { ok: true };
}
function outfitGate() { if (needSite()) return 'outfitting is done at a station'; return null; }

export function buyModule(id, install = true) {
  const g = outfitGate(); if (g) return { ok: false, error: g };
  const mod = eco.moduleById(id);
  const r = eco.purchaseModule(P(), id); if (!r.ok) return { ok: false, error: r.error };
  let p = r.profile;
  if (install && owned()) {
    const cls = activeClass(), i = eco.installModule(p, cls, id);
    if (i.ok) { p = i.profile; p.ships[cls] = validateShip(cls, p.ships[cls]); }
  }
  log({ key: `buy:${id}`, title: mod ? mod.name : id, credits: -(mod ? mod.price : 0), xp: 0 });
  return result({ ok: true, profile: p }, 'module');
}
export function installModule(id) {
  const g = outfitGate(); if (g) return { ok: false, error: g };
  const cls = activeClass(); const r = eco.installModule(P(), cls, id);
  if (r.ok) r.profile.ships[cls] = validateShip(cls, r.profile.ships[cls]);
  return result(r, 'module');
}
export function removeModule(id) {
  const g = outfitGate(); if (g) return { ok: false, error: g };
  const cls = activeClass(); const r = eco.removeModule(P(), cls, id);
  if (r.ok) r.profile.ships[cls] = validateShip(cls, r.profile.ships[cls]);
  return result(r, 'module');
}
export function sellModule(id) { const g = outfitGate(); if (g) return { ok: false, error: g }; return result(eco.sellModule(P(), id), 'module'); }
export function buyShip(id) {
  if (!C.S || !(C.S.state.mode === 'hangar' || C.S.state.mode === 'systems')) return { ok: false, error: 'ships are bought in the hangar' };
  const r = eco.buyShip(P(), id); if (!r.ok) return { ok: false, error: r.error };
  r.profile.ships[id] = validateShip(id, r.profile.ships[id]);
  log({ key: `buy:${id}`, title: `${id} purchased`, credits: -eco.SHIPS[id].price, xp: 0 });
  return result(r, 'ship');
}

// ---------------------------------------------------------------- power
export function shiftPower(ch, dir = 1) { const p = sys.shiftPower(P().power, ch, dir); P().power = normalizePower(p); C.dirty = true; emit('power'); return P().power; }
export function balancePower() { P().power = normalizePower(sys.balancedPower()); C.dirty = true; emit('power'); return P().power; }

// ---------------------------------------------------------------- contracts
function campaignDone() { const m = C.S && C.S.missions; return m && m.progress ? m.progress.data.done.slice() : []; }

export function board() {
  const day = runs.contractDay(), key = `${day}|${rankIndex()}|${campaignDone().length}`;
  if (C.board && C.boardKey === key) return C.board;
  C.board = runs.careerBoard(runs.careerWorld({ day, rankIndex: rankIndex(), done: campaignDone(), finale: P().finale, rep: P().rep, shipClass: activeClass() }));
  C.boardKey = key;
  return C.board;
}
function findContract(id) { return (C.run && C.run.contract.id === id ? C.run.contract : null) || board().find((c) => c.id === id) || null; }

export function contractStatus(c) {
  if (eco.isClaimed(P(), `contract:${c.id}`)) return 'DONE';
  if (eco.isClaimed(P(), `contract-fail:${c.id}`)) return 'FAILED';
  if (C.run && C.run.contract.id === c.id) return 'ACTIVE';
  return 'OPEN';
}

export function accept(id) {
  if (C.run) return { ok: false, error: 'finish or abandon the current contract first' };
  if (!owned()) return { ok: false, error: 'test flight: buy this ship to take paid work' };
  const c = board().find((x) => x.id === id);
  if (!c) return { ok: false, error: 'not on today\'s board' };
  if (contractStatus(c) !== 'OPEN') return { ok: false, error: 'already flown' };
  const ship = shipRec(), fams = ship.modules.map((m) => eco.moduleById(m).family);
  const missing = (c.requiredEquipment || []).filter((f) => !fams.includes(f));
  if (missing.length) return { ok: false, error: `needs ${missing.join(', ')} fitted` };
  const cap = sys.careerStats(activeClass(), ship).cargoT;
  if (c.cargo && c.cargo.massT > cap) return { ok: false, error: `${c.cargo.massT} t of cargo, your hold takes ${cap} t` };
  C.run = runs.startRun(c); C.loadKey = ''; C.lastEvent = null;
  C.dirty = true; persist(true); emit('run');
  say(`Contract accepted: ${c.title}`, 'good');
  return { ok: true };
}

export function abandon() {
  if (!C.run) return { ok: false, error: 'no active contract' };
  const c = C.run.contract;
  setProfile(eco.applyContractFailure(P(), c, true), 'abandon');
  C.run = null; C.loadKey = ''; persist(true); emit('run');
  return { ok: true };
}

function runSnapshot() {
  const S = C.S, st = S.state, fl = st.flight, sim = S.sim, T = fl && fl.telemetry;
  const flying = !!(fl && fl.active && sim && (st.mode === 'flight') && !(st.hsStage >= 1 && st.hsStage <= 7));
  const f = sim && sim.ctrl ? sim.ctrl.forceBody : null;
  return {
    sys: st.currentSystemId, mode: st.mode, flying,
    hullPct: sim ? 100 * sim.state.hull / sim.state.hullMax : 100,
    landed: !!(T && T.landed), onPad: !!(T && T.onPad), padName: fl && fl.derived.landing ? fl.derived.landing.padName : '',
    bodyName: fl ? fl.derived.bodyName : '', altitudeM: T ? T.altitudeCentre : Infinity,
    gLoad: f && sim.body.mass ? Math.hypot(f.x, f.y, f.z) / sim.body.mass / G0 : 0,
    pos: sim ? sim.body.pos : { x: 0, y: 0, z: 0 },
    dock: flying ? dockInfo() : null,
    landingSeq: sim ? sim.state.touchdowns : null,
    landing: sim && sim.landingReport ? { grade: sim.landingReport.grade, outcome: sim.landingReport.outcome } : null,
    assisted: !!(S.ap && S.ap.on), hullHit: C.hullHit,
  };
}

function runFrame(dt) {
  if (!C.run) return;
  const ship = shipRec(), stats = ship ? sys.careerStats(activeClass(), ship) : { gForceDamp: 0 };
  const r = runs.stepRun(C.run, runSnapshot(), dt, { gForceDamp: stats.gForceDamp, sensorMul: C.effects ? C.effects.sensorMul : 1 });
  C.run.progress = r.progress;
  if (!r.event) return;
  const run = C.run; C.run = null; C.loadKey = '';
  if (r.event.type === 'complete') {
    const pay = payParts(runs.runPayout(run));
    bumpDone();
    C.lastEvent = { type: 'complete', title: run.contract.title, reason: r.event.reason, ...pay, grade: run.grade, integrity: run.integrity };
    say(`Contract complete: +${pay.credits} CR, +${pay.xp} XP`, 'good');
  } else {
    const p = eco.applyContractFailure(P(), run.contract, false);
    setProfile({ ...p, stats: { ...p.stats, contractsFailed: p.stats.contractsFailed + 1 } }, 'fail');
    C.lastEvent = { type: 'fail', title: run.contract.title, reason: r.event.reason };
    say(`Contract failed: ${r.event.reason}`, 'bad');
  }
  persist(true); emit('run');
}

/** Campaign completions recorded by missions.js become career credits and XP, once per mission. */
function syncCampaign() {
  for (const id of campaignDone()) {
    const m = CAMPAIGN_MISSIONS.find((x) => x.id === id); if (!m) continue;
    claim(`mission:${id}`, { credits: m.reward, xp: eco.missionXp(m.reward) }, `Mission ${id}`);
  }
}

// ---------------------------------------------------------------- frame hook
function update(dt) {
  if (!C.profile) return;
  C.pollT -= dt;
  if (C.pollT <= 0) { C.pollT = 1; syncCampaign(); }
  flightFrame(dt);
  runFrame(dt);
  C.saveT -= dt;
  if (C.saveT <= 0) { C.saveT = 3; if (C.S.sim) { syncShipFromSim(); C.dirty = true; } persist(); }
  C.uiT -= dt;
  if (C.uiT <= 0) { C.uiT = 0.2; emit('tick'); }
}

// ---------------------------------------------------------------- export / import
export function exportText() { syncShipFromSim(); C.profile.run = C.run; return exportCareer(C.profile); }
export function importText(text) {
  const r = importCareer(text);
  if (!r.ok) return r;
  try { const cur = C.storage.getItem(CAREER_KEY); if (cur != null) C.storage.setItem(BACKUP_KEY, cur); } catch (e) { /* storage blocked */ }
  C.run = r.profile.run || null; C.sim = null; C.loadKey = '';
  setProfile(r.profile, 'import'); persist(true);
  return { ok: true, repaired: r.repaired };
}

// ---------------------------------------------------------------- public API
export function summary() {
  syncShipFromSim(); // live hull / fuel when this ship is flying
  const p = P(), cls = activeClass(), ship = shipRec(cls), rp = eco.rankProgress(p.xp);
  return {
    credits: p.credits, xp: p.xp, rank: rp.name, rankIndex: rp.index, nextRank: rp.next, rankFraction: rp.fraction,
    rep: { ...p.rep }, activeShip: cls, owned: !!ship, testFlight: !ship, ownedShips: Object.keys(p.ships),
    modules: ship ? ship.modules.slice() : [], condition: ship ? { ...ship.cond } : {}, inventory: p.inventory.slice(),
    hull: ship ? ship.hull : 1, fuel: ship ? ship.fuel : 1,
    power: { ...p.power }, effects: C.effects ? { ...C.effects } : sys.powerEffects(p.power, ship ? ship.cond : {}, ship ? sys.careerStats(cls, ship).shield : 0),
    shield: C.shield, shieldCap: C.shieldCap,
    run: C.run ? { id: C.run.contract.id, title: C.run.contract.title, type: C.run.contract.type, progress: C.run.progress || '', t: C.run.t, integrity: C.run.integrity, destination: C.run.contract.destinationName } : null,
    lastEvent: C.lastEvent, stats: { ...p.stats }, migratedFrom: p.migratedFrom.slice(), source: C.load ? C.load.source : '',
  };
}

export function onChange(fn) { C.listeners.add(fn); return () => C.listeners.delete(fn); }
export const internals = C; // for ui.js and tests

/** Boot: load (or migrate) the save, attach the frame hook, publish STELLARIS.career. */
export function initCareer(S, storage) {
  if (S.career) return S.career;
  C.S = S; C.storage = storage;
  C.load = loadCareer(storage);
  C.profile = C.load.profile;
  C.run = C.profile.run ? { ...runs.startRun(C.profile.run.contract), ...C.profile.run } : null;
  if (C.load.corrupt) console.warn('[career] the career save was unreadable; a copy was kept under stellaris.career.v1.corrupt');
  if (C.load.repaired.length) console.warn('[career] repaired save fields:', C.load.repaired.join(', '));
  persist(true);
  S.hooks.update.push(update);
  const api = {
    get state() { return summary(); },
    get profile() { return JSON.parse(JSON.stringify(C.profile)); },
    award, claim, canAfford, spend,
    buyModule, installModule, removeModule, sellModule, buyShip,
    repair, refuel, quotes, serviceSite,
    shiftPower, balancePower,
    board: () => board().map((c) => ({ ...c, status: contractStatus(c) })), accept, abandon,
    exportText, importText, save: () => persist(true), onChange,
    modules: eco.MODULES, ships: eco.SHIPS, ranks: eco.RANKS,
  };
  S.career = api;
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', () => persist(true));
    document.addEventListener('visibilitychange', () => { if (document.hidden) persist(true); });
  }
  return api;
}
