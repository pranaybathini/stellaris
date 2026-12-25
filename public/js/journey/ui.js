// Journey UI: objective strip, radio transcript, checkpoint toasts, failure card, debrief, the hangar entry and the
// canvas markers (route markers, gate rings, pad marker, PAPI) drawn through STELLARIS.hooks.hud. DOM is built here
// from JS; styles live in /css/journey.css (linked from index.js). Respects the HUD mode and reduced motion.
import { RADIO_LINES, SPEAKERS, fillLine } from '../gameplay/radio-lines.js';
import { papi } from './geometry.js';

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
export const fmtTime = (s) => { s = Math.max(0, Math.round(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

/** Speaker and text of a radio line id ('category:index'), or null. */
export function radioText(lineId, ctx = {}) {
  const [cat, i] = String(lineId).split(':'), row = RADIO_LINES[cat] && RADIO_LINES[cat][Number(i) || 0];
  if (!row) return null;
  const text = fillLine(row[1], ctx);
  return text ? { speaker: SPEAKERS[row[0]] || row[0], text } : null;
}

export function createUI(doc = document) {
  const root = el('div', 'jr'); root.id = 'journey-root'; root.hidden = true;
  const strip = el('section', 'jr-strip'); strip.setAttribute('aria-label', 'Journey objectives');
  const head = el('div', 'jr-head'), step = el('span', 'jr-step'), title = el('span', 'jr-title'), clock = el('span', 'jr-clock');
  head.append(step, title, clock);
  const list = el('ul', 'jr-obj'); list.setAttribute('aria-live', 'polite');
  const keys = el('div', 'jr-keys', 'U twice: back to checkpoint');
  strip.append(head, list, keys);
  const radio = el('section', 'jr-radio'); radio.setAttribute('aria-live', 'polite'); radio.setAttribute('aria-label', 'Radio');
  const toasts = el('div', 'jr-toasts'); toasts.setAttribute('role', 'status');
  const fail = el('div', 'jr-fail'); fail.hidden = true; fail.setAttribute('role', 'alertdialog');
  const debrief = el('div', 'jr-debrief'); debrief.hidden = true; debrief.setAttribute('role', 'dialog'); debrief.setAttribute('aria-label', 'Debrief');
  root.append(strip, radio, toasts, fail, debrief);
  doc.body.appendChild(root);

  let lastObj = '';
  const ui = {
    root,
    show(on) { root.hidden = !on; if (!on) { fail.hidden = true; } },
    setObjectives(beat, n, total, objs, t, practice) {
      step.textContent = `${n}/${total}`; title.textContent = beat ? beat.title : ''; clock.textContent = (practice ? 'PRACTICE  ' : '') + fmtTime(t);
      const key = JSON.stringify(objs);
      if (key === lastObj) return;
      lastObj = key; list.textContent = '';
      let firstOpen = true;
      for (const o of objs) {
        const li = el('li', o.done ? 'done' : firstOpen ? 'next' : '');
        if (!o.done) firstOpen = false;
        li.append(el('span', 'jr-tick', o.done ? '✓' : '○'), el('span', 'jr-text', o.text));
        if (o.value) li.append(el('span', 'jr-val', o.value));
        list.append(li);
      }
    },
    radio(speaker, text) {
      const line = el('p', 'jr-line'); line.append(el('b', '', speaker), document.createTextNode(` ${text}`));
      radio.append(line);
      while (radio.children.length > 3) radio.firstChild.remove();
      setTimeout(() => line.classList.add('old'), 14000);
    },
    toast(text, tone = '') {
      const t = el('div', `jr-toast ${tone}`, text); toasts.append(t);
      while (toasts.children.length > 3) toasts.firstChild.remove();
      setTimeout(() => t.classList.add('out'), 3600); setTimeout(() => t.remove(), 4200);
    },
    checkpoint(name) { ui.toast(`Checkpoint: ${name}`, 'checkpoint'); },
    showFail(reason, { onRetry, onAbort, auto, title }) {
      fail.textContent = '';
      fail.append(el('h3', '', title || (auto ? 'Back to the last checkpoint' : 'Contract in trouble')), el('p', '', reason));
      const row = el('div', 'jr-row');
      const retry = el('button', 'cta-btn', 'RETRY FROM CHECKPOINT (U)'), quit = el('button', 'cta-btn secondary', 'ABANDON');
      retry.addEventListener('click', onRetry); quit.addEventListener('click', onAbort);
      row.append(retry, quit); fail.append(row); fail.hidden = false;
    },
    hideFail() { fail.hidden = true; },
    showDebrief(d, { onClose, onAgain }) {
      debrief.textContent = '';
      const card = el('div', 'jr-card');
      card.append(el('div', 'jr-kicker', 'Debrief: Azure Approach'));
      const top = el('div', 'jr-gradeRow');
      top.append(el('div', `jr-grade g-${d.grade}`, d.grade), (() => {
        const c = el('div', 'jr-sum');
        c.append(el('div', 'jr-big', d.practice ? 'Practice run' : 'Buoy cores delivered to pad AZ-3'));
        c.append(el('div', '', `Time ${fmtTime(d.timeS)}   Cargo ${Math.round(d.cargo * 100)}%   Hull ${Math.round(d.hullPct)}%`));
        if (d.notes && d.notes.length) c.append(el('div', 'jr-notes', d.notes.join(' · ')));
        return c;
      })());
      card.append(top);
      const m = el('div', 'jr-metrics');
      for (const x of d.metrics || []) {
        const r = el('div', 'jr-metric'); const bar = el('i'); bar.style.setProperty('--q', String(x.q));
        r.append(el('span', '', x.label), el('b', '', x.value), (() => { const b = el('span', 'jr-bar'); b.append(bar); return b; })());
        m.append(r);
      }
      card.append(m);
      const gates = el('div', 'jr-gates');
      for (const g of d.gates || []) gates.append(el('span', g.hit ? 'hit' : 'miss', `${g.id} ${g.hit ? '✓' : `${g.miss} m`}`));
      if (d.gates && d.gates.length) card.append(gates);
      const pay = el('table', 'jr-pay');
      for (const p of d.reward.parts) { const tr = el('tr'); tr.append(el('td', '', p.label), el('td', '', `${p.credits} CR`), el('td', '', p.xp ? `${p.xp} XP` : '')); pay.append(tr); }
      const tot = el('tr', 'tot'); tot.append(el('td', '', 'Total'), el('td', '', `${d.reward.credits} CR`), el('td', '', `${d.reward.xp} XP`)); pay.append(tot);
      card.append(pay);
      card.append(el('div', 'jr-paid', d.paidText));
      const row = el('div', 'jr-row');
      const again = el('button', 'cta-btn secondary', 'FLY IT AGAIN'), close = el('button', 'cta-btn', 'CONTINUE');
      again.addEventListener('click', onAgain); close.addEventListener('click', onClose);
      row.append(again, close); card.append(row);
      debrief.append(card); debrief.hidden = false;
      close.focus({ preventScroll: true });
    },
    hideDebrief() { debrief.hidden = true; },
    debriefOpen: () => !debrief.hidden,
  };
  return ui;
}

/** Hangar entry: a button under the launch row of the hangar panel. Returns the button (or null without a hangar). */
export function injectHangarEntry(doc, onStart, best) {
  const row = doc.querySelector('#panel-hangar .launch-row');
  if (!row) return null;
  let wrap = doc.getElementById('journey-entry');
  if (!wrap) {
    wrap = el('div', 'jr-entry'); wrap.id = 'journey-entry';
    const b = el('button', 'cta-btn jr-entry-btn'); b.id = 'btn-journey-azure'; b.type = 'button';
    b.append(el('span', 'jr-entry-k', 'Flagship journey'), el('span', 'jr-entry-t', 'Azure Approach'));
    const sub = el('span', 'jr-entry-s'); wrap.append(b, sub);
    b.addEventListener('click', onStart);
    row.insertAdjacentElement('afterend', wrap);
  }
  const sub = wrap.querySelector('.jr-entry-s');
  sub.textContent = best && best.grade ? `Kestrel Relay to Azure Deep Port · best ${best.grade}${best.timeS ? `, ${fmtTime(best.timeS)}` : ''}` : 'Kestrel Relay to Azure Deep Port · 750 CR · about 10 min';
  return wrap.querySelector('button');
}

// ---------------------------------------------------------------------------------------------------------------
// Canvas markers

const COL = { nav: '#62D2E3', text: '#E6EBEF', dim: '#A3AEB9', safe: '#57D18A', caution: '#F2B544', danger: '#FF6A5C', red: '#FF4D4D', white: '#F4F7FA' };
function palette() {
  try {
    const cs = getComputedStyle(document.documentElement), g = (n, f) => cs.getPropertyValue(n).trim() || f;
    COL.nav = g('--ui-nav', COL.nav); COL.safe = g('--ui-safe', COL.safe); COL.caution = g('--ui-caution', COL.caution); COL.danger = g('--ui-danger', COL.danger);
  } catch { /* defaults */ }
}
let palT = -1;

/** Project a sim point through the engine camera. Returns { x, y, on, depth, k } (k: px per metre at that depth). */
export function project(camera, originShift, p, w, h) {
  const rx = p.x / 100 - originShift.x, ry = p.y / 100 - originShift.y, rz = p.z / 100 - originShift.z;
  const v = camera.viewMatrix.elements, P = camera.projectionMatrix.elements;
  const vx = v[0] * rx + v[4] * ry + v[8] * rz + v[12], vy = v[1] * rx + v[5] * ry + v[9] * rz + v[13], vz = v[2] * rx + v[6] * ry + v[10] * rz + v[14];
  if (vz >= -1e-6) { // behind: point the caret the other way
    const a = Math.atan2(vy, vx); return { x: w / 2 - Math.cos(a) * w * 0.4, y: h / 2 + Math.sin(a) * h * 0.4, on: false, depth: -vz, k: 0, ang: a + Math.PI };
  }
  const cx = P[0] * vx + P[8] * vz, cy = P[5] * vy + P[9] * vz, cw = -vz;
  const x = (cx / cw * 0.5 + 0.5) * w, y = (-cy / cw * 0.5 + 0.5) * h;
  const k = (P[5] * h * 0.5) / cw / 100; // px per metre
  const inset = 30, on = x >= inset && x <= w - inset && y >= inset && y <= h - inset;
  return { x: Math.min(w - inset, Math.max(inset, x)), y: Math.min(h - inset, Math.max(inset, y)), on, depth: cw * 100, k, ang: Math.atan2(y - h / 2, x - w / 2) };
}

const fmtD = (m) => (m >= 10e3 ? `${(m / 1e3).toFixed(0)} km` : m >= 1e3 ? `${(m / 1e3).toFixed(1)} km` : `${Math.round(m)} m`);

/**
 * Draw the journey's world markers. model = { markers: [{ p, label, kind: 'marker'|'gate'|'pad', r, dist }],
 * papiElev: deg | null, hudMode, time }.
 */
export function drawHud(c, w, h, S, model) {
  if (!model || !S.camera || !S.camera.viewMatrix) return;
  if (model.time - palT > 5 || palT < 0) { palette(); palT = model.time; }
  const mode = model.hudMode || 'FLIGHT', sim = mode === 'SIMULATION', cine = mode === 'CINEMATIC';
  c.save();
  c.font = `500 11px 'Geist Mono', ui-monospace, monospace`; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.shadowColor = 'rgba(0,0,0,0.85)'; c.shadowBlur = 2;
  for (const m of model.markers) {
    if (cine && m.kind === 'gate' && !m.next) continue;
    const q = project(S.camera, S.originShift, m.p, w, h);
    const colr = m.kind === 'pad' ? COL.safe : m.kind === 'gate' ? (m.next ? COL.nav : COL.dim) : COL.caution;
    c.strokeStyle = colr; c.fillStyle = colr; c.lineWidth = m.next ? 1.8 : 1.1; c.globalAlpha = m.next ? 1 : 0.6;
    if (q.on) {
      if (m.kind === 'gate' || m.kind === 'pad') {
        const r = Math.max(6, Math.min(Math.max(w, h), (m.r || 50) * q.k));
        if (m.kind === 'gate') { // square gate frame with corner brackets
          const s = r, b = Math.max(5, s * 0.35);
          c.beginPath();
          for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
            c.moveTo(q.x + sx * s, q.y + sy * (s - b)); c.lineTo(q.x + sx * s, q.y + sy * s); c.lineTo(q.x + sx * (s - b), q.y + sy * s);
          }
          c.stroke();
        } else { c.beginPath(); c.arc(q.x, q.y, r, 0, Math.PI * 2); c.stroke(); c.beginPath(); c.arc(q.x, q.y, 2.5, 0, Math.PI * 2); c.fill(); }
        if (!cine || m.next) c.fillText(m.label + (sim || m.next ? `  ${fmtD(m.dist)}` : ''), q.x, q.y - Math.max(r, 8) - 9);
      } else { // route marker: diamond
        const s = 8;
        c.beginPath(); c.moveTo(q.x, q.y - s); c.lineTo(q.x + s, q.y); c.lineTo(q.x, q.y + s); c.lineTo(q.x - s, q.y); c.closePath(); c.stroke();
        c.fillText(`${m.label}  ${fmtD(m.dist)}`, q.x, q.y - 18);
      }
    } else if (m.next) { // edge caret toward an off-screen objective
      c.save(); c.translate(q.x, q.y); c.rotate(q.ang);
      c.beginPath(); c.moveTo(10, 0); c.lineTo(-4, -6); c.lineTo(-4, 6); c.closePath(); c.fill(); c.restore();
      c.fillText(m.label, q.x - Math.cos(q.ang) * 26, q.y - Math.sin(q.ang) * 18);
    }
  }
  c.globalAlpha = 1;
  if (model.papiElev != null && !cine) drawPapi(c, w, h, model.papiElev);
  c.restore();
}

/** PAPI bar: four lights, white above the slope, red below (left to right as on the ground). */
export function drawPapi(c, w, h, elev) {
  const lights = papi(elev), x0 = w / 2 - 42, y = h * 0.74;
  c.save(); c.fillStyle = 'rgba(8,11,15,0.55)'; c.fillRect(x0 - 10, y - 12, 104, 24);
  lights.forEach((white, i) => { c.beginPath(); c.fillStyle = white ? COL.white : COL.red; c.arc(x0 + 6 + i * 24, y, 6, 0, Math.PI * 2); c.fill(); });
  c.fillStyle = COL.dim; c.font = `500 10px 'Geist Mono', ui-monospace, monospace`; c.textAlign = 'center';
  c.fillText(`PAPI ${elev.toFixed(1)}°`, w / 2, y + 22);
  c.restore();
}
