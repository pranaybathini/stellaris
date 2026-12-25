// Transient HUD messages: a one-line toast (flight-assist changes and similar) and the landing grade card shown after
// a touchdown, built from the sim's landing report (sim/landing.js). DOM only; created lazily, nothing per frame.

const TOAST_MS = 3200;
const CARD_MS = 7000;
const LEVELS = new Set(['safe', 'caution', 'danger', '']);
const OUTCOME_TEXT = {
  PERFECT: 'Perfect landing', LANDED: 'Landed', HARD: 'Hard landing', DAMAGED: 'Damaged on landing',
  OFF_PAD: 'Landed off the pad', CRASH: 'Crashed',
};

let toastEl = null, toastTimer = 0, cardEl = null, cardTimer = 0;

function host() { return document.body; }

function ensureToast() {
  if (toastEl && toastEl.isConnected) return toastEl;
  toastEl = document.createElement('div');
  toastEl.id = 'hud-toast';
  toastEl.className = 'hud-toast';
  toastEl.setAttribute('role', 'status');
  toastEl.setAttribute('aria-live', 'polite');
  toastEl.hidden = true;
  host().appendChild(toastEl);
  return toastEl;
}

/** Show a one-line message for about three seconds. level: 'safe' | 'caution' | 'danger' | ''. */
export function showToast(text, level = '') {
  if (typeof document === 'undefined') return;
  const el = ensureToast();
  el.textContent = String(text == null ? '' : text).slice(0, 140);
  el.dataset.lv = LEVELS.has(level) ? level : '';
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, TOAST_MS);
}

const finite = (x) => typeof x === 'number' && Number.isFinite(x);

/** Landing report -> plain view model for the card (pure; exported for tests). Returns null for a non-touchdown. */
export function landingCardModel(r) {
  if (!r || typeof r !== 'object' || !OUTCOME_TEXT[r.outcome]) return null;
  const grade = /^[SABCDF]$/.test(r.grade) ? r.grade : 'F';
  const lv = r.outcome === 'CRASH' || r.outcome === 'DAMAGED' || grade === 'F' ? 'danger'
    : r.outcome === 'HARD' || r.outcome === 'OFF_PAD' || grade === 'D' || grade === 'C' ? 'caution' : 'safe';
  const rows = [
    ['SINK', finite(r.verticalSpeed) ? Math.max(0, r.verticalSpeed).toFixed(1) + ' m/s' : '--'],
    ['DRIFT', finite(r.drift) ? r.drift.toFixed(1) + ' m/s' : '--'],
    ['TILT', finite(r.tiltDeg) ? Math.abs(r.tiltDeg).toFixed(0) + '\u00B0' : '--'],
  ];
  if (finite(r.damage) && r.damage > 0.0005) rows.push(['HULL', '\u2212' + Math.max(1, Math.round(r.damage * 100)) + '%']);
  return {
    grade, level: lv, title: OUTCOME_TEXT[r.outcome],
    score: finite(r.score) ? Math.max(0, Math.min(100, Math.round(r.score))) : 0,
    rows,
  };
}

function ensureCard() {
  if (cardEl && cardEl.isConnected) return cardEl;
  cardEl = document.createElement('section');
  cardEl.id = 'hud-landcard';
  cardEl.className = 'hud-landcard';
  cardEl.setAttribute('role', 'status');
  cardEl.setAttribute('aria-live', 'polite');
  cardEl.setAttribute('aria-label', 'Landing result');
  cardEl.hidden = true;
  host().appendChild(cardEl);
  return cardEl;
}

/** Show the landing grade card for a few seconds. Text only goes in through textContent. */
export function showLandingCard(report) {
  if (typeof document === 'undefined') return false;
  const m = landingCardModel(report);
  if (!m) return false;
  const el = ensureCard();
  el.textContent = '';
  el.dataset.lv = m.level;
  const top = document.createElement('div'); top.className = 'lc-top';
  const g = document.createElement('div'); g.className = 'lc-grade'; g.textContent = m.grade;
  const head = document.createElement('div'); head.className = 'lc-head';
  const t = document.createElement('div'); t.className = 'lc-title'; t.textContent = m.title;
  const sc = document.createElement('div'); sc.className = 'lc-score'; sc.textContent = 'SCORE ' + m.score;
  head.append(t, sc); top.append(g, head); el.appendChild(top);
  for (const [k, v] of m.rows) {
    const row = document.createElement('div'); row.className = 'hud-row';
    const a = document.createElement('span'); a.className = 'hud-k'; a.textContent = k;
    const b = document.createElement('span'); b.className = 'hud-v'; b.textContent = v;
    row.append(a, b); el.appendChild(row);
  }
  el.hidden = false;
  clearTimeout(cardTimer);
  cardTimer = setTimeout(() => { el.hidden = true; }, CARD_MS);
  return true;
}

/** Hide both (leaving flight). */
export function hideTransientHud() {
  if (toastEl) toastEl.hidden = true;
  if (cardEl) cardEl.hidden = true;
}
