// Career modal tabs (HTML strings): contract board, outfitting, shipyard, services, pilot record.
// Rendering only; ui.js wires the buttons by their data-act attributes.
import * as eco from '../gameplay/economy.js';
import { AZURE_APPROACH_CONTRACT } from '../gameplay/contracts.js';
import { careerStats, conditionState, shipOffer } from './systems.js';
import { isRunnable } from './runs.js';

export const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const cr = (n) => `${Math.round(n).toLocaleString('en-US')} CR`;
const btn = (act, arg, label, cls = '', disabled = false, title = '') =>
  `<button class="icon-btn cr-btn ${cls}" data-act="${act}" data-arg="${esc(arg)}"${disabled ? ' disabled' : ''}${title ? ` title="${esc(title)}"` : ''}>${esc(label)}</button>`;

const TYPE_LABEL = { cargo: 'CARGO', fragile_cargo: 'FRAGILE', passengers: 'PASSENGERS', emergency_medicine: 'MEDICAL', survey: 'SURVEY', exploration: 'EXPLORE' };
const CAMPAIGN_TITLES = { m1: 'First Light', m2: 'The Nerath Run', m3: 'Quiet Jump', m4: 'The Silent Beacon', m5: 'Convoy to Hyperion', m6: 'Ice Run', m7: 'Shadow of Talvan', m8: 'Ashfall', m9: 'The Long Quiet' };

function contractCard(c, st, ctx) {
  const where = c.destination.kind === 'base' ? 'LAND' : c.destination.kind === 'station' ? 'DOCK' : 'SURVEY';
  const req = [];
  if (c.cargo) req.push(`${c.cargo.massT} t ${esc(c.cargo.name)}${c.cargo.fragility >= 0.5 ? ' (fragile)' : ''}`);
  if (c.passengers) req.push(`${c.passengers} passengers`);
  if (c.deadlineMinutes) req.push(`deadline ${c.deadlineMinutes} min`);
  if ((c.requiredEquipment || []).length) req.push(`needs ${c.requiredEquipment.join(', ')}`);
  if ((c.recommendedEquipment || []).length) req.push(`advised: ${c.recommendedEquipment.join(', ')}`);
  const bonus = (c.optionalObjectives || []).map((o) => `<li>${esc(o.text)} <b>+${o.bonus}</b></li>`).join('');
  const status = c.status;
  let action;
  if (status === 'ACTIVE') action = btn('abandon', c.id, 'Abandon', 'danger');
  else if (status === 'DONE') action = '<span class="cr-tag good">PAID</span>';
  else if (status === 'FAILED') action = '<span class="cr-tag bad">FAILED</span>';
  else action = btn('accept', c.id, 'Accept', 'primary', ctx.busy || ctx.testFlight, ctx.testFlight ? 'Test flight: buy this ship first' : ctx.busy ? 'One contract at a time' : '');
  return `<article class="cr-card${status === 'ACTIVE' ? ' active' : ''}">
    <header><span class="cr-type">${TYPE_LABEL[c.type] || esc(c.type)}</span><span class="cr-risk risk-${esc(c.risk.level)}">${esc(c.risk.level)}</span><span class="cr-pay">${cr(c.reward.credits)} · ${c.reward.xp} XP</span></header>
    <h3>${esc(c.title)}</h3>
    <p>${esc(c.description)}</p>
    <div class="cr-meta">${where} ${esc(c.destinationName)} · ${esc(c.destination.sys)} · ~${c.expectedMinutes} min · ${esc(c.employer.name)}</div>
    ${req.length ? `<div class="cr-meta">${req.join(' · ')}</div>` : ''}
    ${bonus ? `<ul class="cr-bonus">${bonus}</ul>` : ''}
    <footer>${action}</footer>
  </article>`;
}

export function renderContracts(ctx) {
  const { summary: s, board, missions } = ctx;
  let campaign = '';
  if (missions) {
    const next = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7', 'm8', 'm9'].find((id) => !missions.includes(id));
    campaign = next
      ? `<article class="cr-card campaign"><header><span class="cr-type">CAMPAIGN</span><span class="cr-pay">The Quiet Route</span></header>
          <h3>${esc(CAMPAIGN_TITLES[next])}</h3><p>Varn has the next job of the story. The briefing opens in the mission log; the campaign pays through it.</p>
          <footer>${btn('mission', next, 'Open briefing', 'primary')}</footer></article>`
      : '<article class="cr-card campaign"><h3>The Quiet Route is complete</h3><p>Missions replay from the mission log (M).</p></article>';
  }
  const flag = ctx.journey
    ? `<article class="cr-card"><header><span class="cr-type">FLAGSHIP</span><span class="cr-pay">${cr(AZURE_APPROACH_CONTRACT.reward.credits)}</span></header><h3>${esc(AZURE_APPROACH_CONTRACT.title)}</h3><p>${esc(AZURE_APPROACH_CONTRACT.description)}</p><footer>${btn('journey', '', 'Fly the Azure Approach', 'primary')}</footer></article>`
    : '';
  const run = s.run ? `<div class="cr-active"><b>ACTIVE</b> ${esc(s.run.title)}<br><span>${esc(s.run.progress || 'Launch to start')}</span></div>` : '';
  const last = s.lastEvent ? `<div class="cr-last ${s.lastEvent.type}">${s.lastEvent.type === 'complete' ? `Completed ${esc(s.lastEvent.title)}: +${cr(s.lastEvent.credits)}, +${s.lastEvent.xp} XP${s.lastEvent.grade ? `, landing ${esc(s.lastEvent.grade)}` : ''}` : `Failed ${esc(s.lastEvent.title)}: ${esc(s.lastEvent.reason)}`}</div>` : '';
  const tf = s.testFlight ? `<div class="cr-warn">TEST FLIGHT: the ${esc(s.activeShip)} is not yours. Free flight only; buy it in the shipyard or pick an owned ship to take paid work.</div>` : '';
  const cards = board.filter(isRunnable).map((c) => contractCard(c, c.status, { busy: !!s.run && c.status !== 'ACTIVE', testFlight: s.testFlight })).join('');
  return `${tf}${run}${last}<div class="cr-grid">${campaign}${flag}${cards || '<p class="cr-empty">No work today.</p>'}</div>`;
}

export function renderOutfit(ctx) {
  const { summary: s, profile, site } = ctx;
  if (s.testFlight) return `<div class="cr-warn">Test flight: outfitting is for ships you own.</div>`;
  const cls = s.activeShip, ship = profile.ships[cls], spec = eco.SHIPS[cls];
  const stats = careerStats(cls, ship), base = eco.applyModules(cls, []);
  const fams = ship.modules.map((m) => eco.moduleById(m).family);
  const fitted = ship.modules.map((id) => {
    const m = eco.moduleById(id), c = ship.cond[id];
    return `<li><b>${esc(m.name)}</b> <span class="cr-cond c-${conditionState(c)}">${conditionState(c)} ${Math.round(c)}%</span> ${btn('remove', id, 'Remove', '', !site)}</li>`;
  }).join('') || '<li class="cr-empty">No modules fitted</li>';
  const inv = profile.inventory.map((id, i) => { const m = eco.moduleById(id); return `<li>${esc(m.name)} ${btn('install', id, 'Fit', '', !site || fams.includes(m.family) || ship.modules.length >= spec.slots)} ${btn('sell', id, `Sell ${cr(m.price * eco.MODULE_REFUND)}`, '', !site)}</li>`; }).join('');
  const rows = eco.MODULES.map((m) => {
    const locked = s.rankIndex < m.minRank, have = fams.includes(m.family);
    const why = locked ? `needs ${eco.RANKS[m.minRank].name}` : have ? 'family fitted' : s.credits < m.price ? 'not enough credits' : !site ? 'dock at a station' : '';
    return `<tr class="${locked ? 'locked' : ''}"><td><b>${esc(m.name)}</b><small>${esc(m.blurb)}</small></td><td class="num">${cr(m.price)}</td>
      <td>${btn('buy', m.id, have ? 'Fitted' : 'Buy + fit', 'primary', !!why, why)}</td></tr>`;
  }).join('');
  const LBL = { hull: 'HULL', shield: 'SHIELD', cargoT: 'CARGO', maxSpeed: 'MAX SPD', accel: 'ACCEL', heatCap: 'HEAT CAP', scanRange: 'SCAN', jumpLY: 'JUMP' };
  const delta = (k, unit = '', d = 0) => { const v = stats[k], b = base[k]; const diff = Math.round((v - b) * 10 ** d) / 10 ** d; return `<span>${LBL[k] || k} ${v.toFixed ? +v.toFixed(d) : v}${unit}${diff ? ` <i class="${diff > 0 ? 'up' : 'dn'}">${diff > 0 ? '+' : ''}${diff}</i>` : ''}</span>`; };
  return `<div class="cr-two">
    <section><h4>${esc(cls)} · ${ship.modules.length}/${spec.slots} slots</h4><ul class="cr-list">${fitted}</ul>
      ${inv ? `<h4>In storage</h4><ul class="cr-list">${inv}</ul>` : ''}
      <div class="cr-stats">${delta('hull')}${delta('shield')}${delta('cargoT', ' t')}${delta('maxSpeed', '', 0)}${delta('accel', '', 1)}${delta('heatCap', '', 0)}${delta('scanRange', '', 0)}${delta('jumpLY', ' LY')}</div>
      <p class="cr-note">Flight effect: hull, engines, cooling, fuel and sensor modules change the ship-sim (mass, thrust, heat, hull, fuel, sensor range); shields and dampers act on damage and felt g.</p>
    </section>
    <section><table class="cr-table"><tbody>${rows}</tbody></table></section></div>`;
}

export function renderShipyard(ctx) {
  const { summary: s, profile } = ctx;
  const rows = Object.entries(eco.SHIPS).map(([id, sp]) => {
    const o = shipOffer(profile, id, s.rankIndex);
    let act;
    if (o.state === 'OWNED') act = id === s.activeShip ? '<span class="cr-tag good">FLYING</span>' : btn('fly', id, 'Fly this ship');
    else act = btn('buyship', id, `Buy ${cr(sp.price)}`, 'primary', o.state !== 'BUY' || !ctx.inHangar, o.state === 'RANK' ? `needs ${eco.RANKS[o.minRank].name}` : o.state === 'CREDITS' ? 'not enough credits' : !ctx.inHangar ? 'ships are sold in the hangar' : '');
    const tag = o.state === 'OWNED' ? '<span class="cr-tag good">OWNED</span>' : o.state === 'RANK' ? `<span class="cr-tag">${esc(eco.RANKS[o.minRank].name)}</span>` : `<span class="cr-tag">${cr(sp.price)}</span>`;
    return `<tr><td><b>${esc(id)}</b> ${tag}<small>${esc(sp.role)} · hull ${sp.hull} · cargo ${sp.cargoT} t · ${sp.slots} slots · jump ${sp.jumpLY} LY</small></td><td>${act}</td></tr>`;
  }).join('');
  return `<p class="cr-note">The Nova is yours. Other classes can be test-flown from the fleet registry (free flight, no paid work) and bought here.</p><table class="cr-table"><tbody>${rows}</tbody></table>`;
}

export function renderServices(ctx) {
  const { summary: s, quotes: q, site } = ctx;
  const cond = Object.entries(s.condition).map(([k, c]) => {
    const m = eco.moduleById(k);
    return `<li>${esc(m ? m.name : k.toUpperCase())} <span class="cr-cond c-${conditionState(c)}">${conditionState(c)} ${Math.round(c)}%</span></li>`;
  }).join('');
  const where = site ? `<div class="cr-ok">Services available: ${esc(site.name)}</div>` : '<div class="cr-warn">No services here. Dock at a station, land on a pad or return to the hangar.</div>';
  return `${where}<div class="cr-two"><section>
      <h4>Hull ${Math.round(s.hull * 100)}% · Fuel ${Math.round(s.fuel * 100)}%</h4><ul class="cr-list">${cond}</ul></section>
    <section class="cr-svc">
      <div><b>Repair hull and systems</b><span>${q.repair.total ? `${cr(q.repair.total)} (hull ${cr(q.repair.hull)}, parts ${cr(q.repair.parts)})` : 'nothing to repair'}</span>${btn('repair', '', 'Repair', 'primary', !site || !q.repair.total || s.credits < q.repair.total || s.testFlight)}</div>
      <div><b>Refuel</b><span>${q.refuel.total ? `${q.refuel.kg.toLocaleString('en-US')} kg for ${cr(q.refuel.total)}` : 'tank full'}</span>${btn('refuel', '', 'Refuel', 'primary', !site || !q.refuel.total || s.credits < q.refuel.total || s.testFlight)}</div>
    </section></div>`;
}

export function renderPilot(ctx) {
  const { summary: s, profile } = ctx;
  const reps = Object.entries(s.rep).map(([f, v]) => `<li>${esc(f)} <b>${v}</b> ${esc(eco.repTier(v))}</li>`).join('') || '<li class="cr-empty">No standing yet</li>';
  const hist = profile.history.slice(-8).reverse().map((h) => `<li>${esc(h.title)} <b class="${h.credits < 0 ? 'dn' : 'up'}">${h.credits >= 0 ? '+' : ''}${h.credits.toLocaleString('en-US')}</b>${h.xp ? ` · +${h.xp} XP` : ''}</li>`).join('') || '<li class="cr-empty">Nothing yet</li>';
  return `<div class="cr-two"><section>
      <h4>${esc(s.rank)} · ${s.xp.toLocaleString('en-US')} XP</h4>
      <div class="cr-bar"><i style="width:${Math.round(s.rankFraction * 100)}%"></i></div>
      <p class="cr-note">${s.nextRank ? `Next: ${esc(s.nextRank)}` : 'Top rank'} · ${s.stats.contractsDone} contracts · ${s.stats.contractsFailed} failed</p>
      <h4>Reputation</h4><ul class="cr-list">${reps}</ul>
      <h4>Ledger</h4><ul class="cr-list">${hist}</ul></section>
    <section><h4>Save file</h4>
      <p class="cr-note">Career save <code>stellaris.career.v1</code>${s.migratedFrom.length ? `, migrated from ${esc(s.migratedFrom.join(', '))}` : ''}. Copy the text to back it up; paste a save and press Import to restore it (the current save is kept as a backup).</p>
      <textarea id="cr-save-text" class="cr-text" spellcheck="false" aria-label="Career save text"></textarea>
      <div class="cr-row">${btn('export', '', 'Show save text')}${btn('copy', '', 'Copy')}${btn('import', '', 'Import', 'primary')}</div>
      <div id="cr-save-msg" class="cr-note" role="status"></div></section></div>`;
}
