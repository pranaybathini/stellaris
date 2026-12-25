// Discovery DOM: the message card (clue, find, payoff) and the exploration journal overlay. Text goes in through
// textContent only. Styling in /css/discovery.css (tokens from game.css).
import { DISCOVERIES, summary } from '../gameplay/journal.js';
import { SITES } from './sites.js';
import { lastStage, stagePayout } from './logic.js';

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const SYSTEM_NAMES = { SOLARIS: 'Solaris Prime', HELIOS: 'Helios Binary', PROXIMA: 'Proxima Crimson', CRONUS: 'Cronus Major', TALVAN: 'Talvan Expanse', CRYOS: 'Cryos Terminus', VULCAN: 'Vulcan Forge', AETHERIA: 'Aetheria Veil' };
const BODY_COUNT = 17;
export const JOURNAL_KEY_LABEL = '`';

export function fmtKm(km) {
  if (!Number.isFinite(km)) return '0 km';
  if (km >= 1e6) return `${(km / 1e6).toFixed(2)} million km`;
  if (km >= 100) return `${Math.round(km).toLocaleString('en-GB')} km`;
  return `${km.toFixed(1)} km`;
}
export function fmtDuration(s) {
  s = Math.max(0, Math.floor(s || 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return h ? `${h} h ${String(m).padStart(2, '0')} min` : m ? `${m} min ${String(sec).padStart(2, '0')} s` : `${sec} s`;
}
const fmtDate = (t) => { if (!t || t < 1e11) return ''; try { return new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }); } catch { return ''; } };

/** Status of one discovery for the journal: 'logged' | 'located' | 'signal' | 'rumour'. */
export function statusOf(stage, built) {
  if (stage >= 2) return 'logged';
  if (stage === 1) return 'located';
  if (stage === 0 && built) return 'signal';
  return 'rumour';
}
const STATUS_TEXT = { logged: 'Logged', located: 'Located', signal: 'Signal', rumour: 'Rumour' };

export function createDiscoveryUI(doc = document) {
  // ---------------------------------------------------------------- message card
  const card = el('section', 'dc-card'); card.hidden = true; card.setAttribute('role', 'status'); card.setAttribute('aria-live', 'polite');
  const cardK = el('div', 'dc-card-k'), cardT = el('div', 'dc-card-t'), cardB = el('div', 'dc-card-b'), cardR = el('div', 'dc-card-r');
  card.append(cardK, cardT, cardB, cardR);
  doc.body.appendChild(card);
  let cardTimer = 0, shownId = null;
  const queue = [];
  function dismiss() { clearTimeout(cardTimer); card.hidden = true; shownId = null; setTimeout(() => { if (card.hidden) showNext(); }, 400); }
  card.addEventListener('click', dismiss);
  function showNext(direct) {
    const m = direct || queue.shift(); if (!m) { shownId = null; return; }
    shownId = m.id || null;
    cardK.textContent = m.kicker || ''; cardT.textContent = m.title || '';
    cardB.replaceChildren(...(Array.isArray(m.body) ? m.body : [m.body]).filter(Boolean).map((p) => el('p', '', p)));
    cardR.textContent = m.reward || ''; cardR.hidden = !m.reward;
    card.dataset.tone = m.tone || '';
    card.hidden = false;
    clearTimeout(cardTimer);
    cardTimer = setTimeout(dismiss, m.ms || 9000);
  }
  /** Queue a card. A newer card for the same discovery (m.id) replaces its older cards still waiting in the queue. */
  function message(m) {
    if (m.id) for (let i = queue.length - 1; i >= 0; i--) if (queue[i].id === m.id) queue.splice(i, 1);
    if (!card.hidden && m.id && m.id === shownId) { clearTimeout(cardTimer); showNext(m); return; } // the story moved on: show it now
    queue.push(m);
    if (card.hidden) showNext();
  }

  // ---------------------------------------------------------------- journal overlay
  const scrim = el('div', 'dc-journal'); scrim.hidden = true; scrim.setAttribute('role', 'dialog'); scrim.setAttribute('aria-modal', 'true'); scrim.setAttribute('aria-label', 'Exploration journal');
  const panel = el('div', 'dc-j-panel');
  const head = el('header', 'dc-j-head');
  const title = el('h2', 'dc-j-title', 'Exploration journal');
  const close = el('button', 'dc-j-close', `Close  [${JOURNAL_KEY_LABEL}]`); close.type = 'button';
  head.append(title, close);
  const body = el('div', 'dc-j-body');
  panel.append(head, body); scrim.append(panel);
  doc.body.appendChild(scrim);
  let onClose = () => {};
  close.addEventListener('click', () => onClose());
  scrim.addEventListener('click', (e) => { if (e.target === scrim) onClose(); });

  function section(name, ...kids) { const s = el('section', 'dc-j-sec'); s.append(el('h3', 'dc-j-h', name), ...kids); return s; }
  function cells(rows) {
    const g = el('dl', 'dc-j-cells');
    for (const [k, v, sub] of rows) { const c = el('div', 'dc-j-cell'); c.append(el('dt', '', k), el('dd', '', v)); if (sub) c.append(el('span', 'dc-j-sub', sub)); g.append(c); }
    return g;
  }

  /** model = { journal, progress, built: Set(ids), live: { id: { distM } }, isDone(id), missionTitle(id) } */
  function render(model) {
    const j = model.journal, sm = summary(j), P = model.progress;
    const left = el('div', 'dc-j-col'), right = el('div', 'dc-j-col dc-j-wide');
    const logged = DISCOVERIES.filter((d) => (P.entries[d.id] || { stage: -1 }).stage >= lastStage(d)).length;
    const located = DISCOVERIES.filter((d) => (P.entries[d.id] || { stage: -1 }).stage === 1).length;
    left.append(section('Overview', cells([
      ['Distance flown', fmtKm(j.stats.distanceKm)],
      ['Time flown', fmtDuration(j.stats.flightSeconds)],
      ['Systems visited', `${sm.systemsVisited} of 8`],
      ['Worlds passed close', `${sm.bodiesVisited} of ${BODY_COUNT}`],
      ['Landings', String(j.stats.landings), sm.bestGrade ? `best grade ${sm.bestGrade}` : null],
      ['Discoveries logged', `${logged} of ${DISCOVERIES.length}`, located ? `${located} located` : null],
      ['Photo mode sessions', String(j.photos.length)],
      ['Hyperspace jumps', String(j.stats.jumps)],
    ])));
    const R = j.records, rec = [];
    if (R.topSpeed) rec.push(['Top speed', `${Math.round(R.topSpeed.value).toLocaleString('en-GB')} m/s`]);
    if (R.topCruiseSpeed) rec.push(['Fastest cruise', `${(R.topCruiseSpeed.value / 1000).toFixed(1)} km/s`]);
    if (R.longestFlightKm) rec.push(['Longest flight', fmtKm(R.longestFlightKm.value), 'launch to touchdown']);
    if (R.bestLandingScore) rec.push(['Best landing', `${Math.round(R.bestLandingScore.value)} / 100`, R.bestLandingScore.context || null]);
    left.append(section('Personal records', rec.length ? cells(rec) : el('p', 'dc-j-empty', 'No records yet. Fly, land, and they will appear here.')));

    const sysList = el('ul', 'dc-j-list');
    for (const id of Object.keys(SYSTEM_NAMES)) {
      const v = j.systems[id], li = el('li', v ? '' : 'dc-dim');
      li.append(el('span', 'dc-j-name', SYSTEM_NAMES[id]), el('span', 'dc-j-meta', v ? `${v.visits} ${v.visits === 1 ? 'visit' : 'visits'}${fmtDate(v.first) ? ` · first ${fmtDate(v.first)}` : ''}` : 'not visited'));
      const bodies = Object.entries(j.bodies).filter(([, b]) => b.sys === id);
      if (bodies.length) { const sub = el('div', 'dc-j-bodies'); sub.textContent = bodies.map(([bid, b]) => `${prettyBody(bid)} ${b.closest != null ? `(closest ${fmtKm(b.closest)})` : ''}`).join(' · '); li.append(sub); }
      sysList.append(li);
    }
    left.append(section('Systems and worlds', sysList));

    // discoveries: logged first, then located, signal, rumours
    const order = { logged: 0, located: 1, signal: 2, rumour: 3 };
    const items = DISCOVERIES.map((d) => {
      const stage = (P.entries[d.id] || { stage: -1 }).stage, built = model.built.has(d.id);
      return { d, stage, built, st: statusOf(stage, built) };
    }).sort((a, b) => order[a.st] - order[b.st]);
    const dl = el('ul', 'dc-j-disc');
    for (const it of items) {
      const { d, st } = it, site = SITES.find((s) => s.id === d.id);
      const li = el('li', `dc-d dc-d-${st}`);
      const top = el('div', 'dc-d-top');
      top.append(el('span', 'dc-d-title', d.title || d.id), el('span', 'dc-d-sys', SYSTEM_NAMES[d.sys] || d.sys), el('span', `dc-chip dc-chip-${st}`, STATUS_TEXT[st]));
      li.append(top);
      if (st === 'logged') {
        for (const p of (site && site.story) || [d.chain[d.chain.length - 1]]) li.append(el('p', 'dc-d-text', p));
        li.append(el('p', 'dc-d-meta', rewardLine(d, P)));
      } else if (st === 'located') {
        li.append(el('p', 'dc-d-text', (site && site.found) || d.chain[1]));
        const live = model.live[d.id];
        li.append(el('p', 'dc-d-meta', live && Number.isFinite(live.distM) ? `${site ? site.target.toLowerCase() : 'target'}: ${fmtKm(live.distM / 1000)} away` : `In ${SYSTEM_NAMES[d.sys]}`));
      } else if (st === 'signal') {
        li.append(el('p', 'dc-d-text', (site && site.clue) || d.chain[0]));
        li.append(el('p', 'dc-d-meta', `Follow the ${site ? site.marker.toLowerCase() : 'signal'} bearing on your HUD${fmtDate((P.entries[d.id] || {}).at?.[0]) ? ` · heard ${fmtDate(P.entries[d.id].at[0])}` : ''}`));
      } else {
        li.append(el('p', 'dc-d-text', d.chain[0]));
        const locked = d.needs && !model.isDone(d.needs);
        li.append(el('p', 'dc-d-meta', locked ? `Unconfirmed rumour. Nobody will talk about it until after ${model.missionTitle(d.needs)}.` : site ? `Unconfirmed rumour. Fly near ${shortBody(site.body)} in ${SYSTEM_NAMES[d.sys]} to pick up its signal.` : `Unconfirmed rumour from ${SYSTEM_NAMES[d.sys]}. No signal source charted yet.`));
      }
      dl.append(li);
    }
    right.append(section('Discoveries and lore', dl));

    const land = el('ul', 'dc-j-list');
    const recent = j.landings.slice(-8).reverse();
    for (const l of recent) { const li = el('li'); li.append(el('span', `dc-grade dc-grade-${l.grade}`, l.grade), el('span', 'dc-j-name', prettyBase(l.base)), el('span', 'dc-j-meta', `${l.score} / 100 · ${(+l.vs || 0).toFixed(1)} m/s${fmtDate(l.t) ? ` · ${fmtDate(l.t)}` : ''}`)); land.append(li); }
    left.append(section('Recent landings', recent.length ? land : el('p', 'dc-j-empty', 'No successful landings logged yet.')));
    const ph = el('ul', 'dc-j-list');
    for (const p of j.photos.slice(-5).reverse()) { const li = el('li'); li.append(el('span', 'dc-j-name', p.subject), el('span', 'dc-j-meta', `${p.altKm != null ? `${fmtKm(p.altKm)} up · ` : ''}${fmtDate(p.t)}`)); ph.append(li); }
    left.append(section('Photo mode', j.photos.length ? ph : el('p', 'dc-j-empty', 'Press C until the camera reads PHOTO to frame a shot; each session is logged here.')));

    body.replaceChildren(left, right);
  }

  return {
    message,
    open(model, closeFn) { onClose = closeFn; render(model); scrim.hidden = false; close.focus({ preventScroll: true }); },
    refresh(model) { if (!scrim.hidden) { const top = body.scrollTop; render(model); body.scrollTop = top; } },
    close() { scrim.hidden = true; },
    get isOpen() { return !scrim.hidden; },
    elements: { card, scrim },
  };
}

/** The journal's reward line for a logged discovery: what the career ledger actually paid across its stages. */
export function rewardLine(d, P) {
  let credits = 0, xp = 0, granted = 0, settled = 0, pending = 0;
  for (let s = 1; s <= lastStage(d); s++) {
    const pay = stagePayout(d, s); if (!pay) continue;
    const paid = P.paid[`discovery:${d.id}:${s}`];
    if (!paid) { pending++; continue; }
    settled++; if (paid.granted) { granted++; credits += paid.credits; xp += paid.xp; }
  }
  const un = d.unlock ? ` · unlocked: ${unlockName(d.unlock)}` : '';
  if (pending) return `Reward ${d.reward.credits} CR, ${d.reward.xp} XP: pays when the career account is open${un}`;
  if (granted) return `Reward paid: ${credits} CR, ${xp} XP${un}`;
  return settled ? `Logged (reward was already on your account)${un}` : `Logged${un}`;
}
const shortBody = (name) => String(name).replace(/\s*\(.*\)/, '');

const UNLOCKS = { 'storm-forecast': 'Azure storm forecasts', 'relay-map': 'first relay chain map', 'flare-warning': 'Proxima flare warnings', 'named-view': 'a view named after you', 'kelp-vault': 'kelp seed vault', 'atlas-entry': 'atlas entry', 'ymir-claim': 'Ymir water claim', 'crystal-route': 'crystal contract route' };
export const unlockName = (u) => UNLOCKS[u] || u;
const prettyBody = (id) => id.split('-').map((w) => (/^[ivx]+$/.test(w) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1))).join(' ');
const prettyBase = (b) => String(b || 'surface').replace(/\s+/g, ' ').slice(0, 40);
