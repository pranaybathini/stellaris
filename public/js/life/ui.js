// Living-universe DOM: the radio subtitle panel (bottom centre, above the flight bar, clear of the instrument
// columns), an event chip with an optional action button, and a WORLD block injected into the settings modal.
// Everything is created at runtime; the stylesheet is /css/life.css (linked by index.js).
import { EVENT_LEVELS } from './settings.js';

const el = (doc, tag, cls, text) => { const e = doc.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const LEVEL_LABEL = { OFF: 'Off', CALM: 'Calm', LIVELY: 'Lively' };

/** Seconds a subtitle stays: about 15 characters a second, 3.5 to 9 s. */
export const holdSeconds = (text) => Math.min(9, Math.max(3.5, String(text || '').length / 15 + 1.5));

export function createLifeUi(doc, { getSettings, setSettings } = {}) {
  const root = el(doc, 'div', 'life-ui');
  root.id = 'life-ui';
  root.setAttribute('aria-live', 'polite');
  const subs = el(doc, 'div', 'life-subs');
  const chip = el(doc, 'div', 'life-chip');
  chip.hidden = true;
  const chipText = el(doc, 'span', 'life-chip-text');
  const chipBtn = el(doc, 'button', 'life-chip-btn');
  chipBtn.type = 'button';
  chip.append(chipText, chipBtn);
  root.append(chip, subs);
  doc.body.appendChild(root);

  const lines = []; // { node, until }
  let clock = 0, chipAction = null, chipUntil = 0;

  function subtitle(line, priority = 0) {
    const s = getSettings ? getSettings() : {};
    if (s.subtitles === false) return null;
    const node = el(doc, 'p', `life-sub${priority >= 2 ? ' warn' : priority >= 1 ? ' atc' : ''}`);
    const who = el(doc, 'b', null, line.speakerName || line.speaker || 'Radio');
    node.append(who, doc.createTextNode(` ${line.text}`));
    subs.appendChild(node);
    lines.push({ node, until: clock + holdSeconds(line.text) });
    while (lines.length > 2) { const o = lines.shift(); o.node.remove(); }
    return node;
  }

  /** Event chip: text, optional { label, onPress }, seconds to show (0 = until cleared). */
  function setChip(text, action = null, seconds = 0, tone = '') {
    if (!text) { chip.hidden = true; chipAction = null; return; }
    chip.hidden = false;
    chip.className = `life-chip${tone ? ` ${tone}` : ''}`;
    chipText.textContent = text;
    chipAction = action;
    chipBtn.hidden = !action;
    if (action) chipBtn.textContent = action.label;
    chipUntil = seconds > 0 ? clock + seconds : Infinity;
  }
  chipBtn.addEventListener('click', () => { const a = chipAction; if (a && a.onPress) a.onPress(); });

  function update(dt, show) {
    clock += dt > 0 ? dt : 0;
    root.classList.toggle('on', !!show);
    for (let i = lines.length - 1; i >= 0; i--) {
      const l = lines[i];
      if (clock > l.until) { l.node.remove(); lines.splice(i, 1); }
      else l.node.classList.toggle('fading', l.until - clock < 1.2);
    }
    if (!chip.hidden && clock > chipUntil) setChip(null);
  }

  // --- settings: a WORLD block in the settings modal ---------------------------------------------------------------
  function injectSettings() {
    const modal = doc.getElementById('settings-modal');
    if (!modal || doc.getElementById('set-life-events')) return !!modal;
    const sfx = doc.getElementById('set-sfx');
    const anchor = sfx && sfx.closest('.set-row');
    const col = anchor ? anchor.parentElement : modal.querySelector('.settings-col');
    if (!col) return false;
    const box = el(doc, 'div', 'life-settings');
    box.appendChild(el(doc, 'div', 'menu-h', 'WORLD'));
    const s = getSettings();

    const evRow = el(doc, 'label', 'set-row'); evRow.htmlFor = 'set-life-events';
    evRow.appendChild(el(doc, 'span', null, 'World events'));
    const sel = el(doc, 'select', 'select-input'); sel.id = 'set-life-events';
    for (const lv of EVENT_LEVELS) { const o = el(doc, 'option', null, LEVEL_LABEL[lv]); o.value = lv; sel.appendChild(o); }
    sel.value = s.worldEvents;
    sel.addEventListener('change', () => setSettings({ worldEvents: sel.value }));
    evRow.appendChild(sel);

    const volRow = el(doc, 'label', 'set-row'); volRow.htmlFor = 'set-life-radio';
    const volLbl = el(doc, 'span', null, 'Radio volume ');
    const out = el(doc, 'output', null, `${Math.round(s.radioVolume * 100)}%`); out.id = 'set-life-radio-val';
    volLbl.appendChild(out);
    const vol = el(doc, 'input'); vol.type = 'range'; vol.id = 'set-life-radio'; vol.min = '0'; vol.max = '1'; vol.step = '0.05'; vol.value = String(s.radioVolume);
    vol.addEventListener('input', () => { out.textContent = `${Math.round(vol.value * 100)}%`; setSettings({ radioVolume: Number(vol.value) }); });
    volRow.append(volLbl, vol);

    const subRow = el(doc, 'label', 'set-row check'); subRow.htmlFor = 'set-life-subs';
    const cb = el(doc, 'input'); cb.type = 'checkbox'; cb.id = 'set-life-subs'; cb.checked = s.subtitles !== false;
    cb.addEventListener('change', () => setSettings({ subtitles: cb.checked }));
    subRow.append(cb, el(doc, 'span', null, 'Radio subtitles'));

    const trRow = el(doc, 'label', 'set-row check'); trRow.htmlFor = 'set-life-traffic';
    const tb = el(doc, 'input'); tb.type = 'checkbox'; tb.id = 'set-life-traffic'; tb.checked = s.traffic !== false;
    tb.addEventListener('change', () => setSettings({ traffic: tb.checked }));
    trRow.append(tb, el(doc, 'span', null, 'Civilian traffic'));

    box.append(evRow, volRow, subRow, trRow);
    if (anchor && anchor.nextSibling) col.insertBefore(box, anchor.nextSibling); else col.appendChild(box);
    return true;
  }

  return { root, subtitle, setChip, update, injectSettings, get lines() { return lines.length; } };
}
