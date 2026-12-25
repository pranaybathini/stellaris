// Settings > Controls: gamepad options and the key binding list (press a key to rebind, conflicts, reset).
// Markup root is #set-controls in game.html; everything inside it is built here.
import { ACTIONS, MAX_KEYS_PER_ACTION, RESERVED, actionById, assignBinding, clearBinding, defaultBindings, keyLabel, unboundActions } from './input-bindings.js';
import { DEFAULT_GAMEPAD } from './input-gamepad.js';
import { captureNextKey, gamepadId } from './input-router.js';

const U = { root: null, list: null, status: null, pending: null, cancel: null, getSettings: null, update: null };
const esc = (v) => String(v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/** Build the Controls section. `getSettings()` returns state.settings, `update(patch)` is settings.updateSettings. */
export function initControlsUI({ getSettings, update }) {
  const root = document.getElementById('set-controls');
  if (!root) return;
  U.root = root; U.getSettings = getSettings; U.update = update;
  root.innerHTML = `
    <div class="menu-h">GAMEPAD</div>
    <p class="set-note" id="set-pad-status" role="status"></p>
    <label class="set-row check" for="set-pad-enabled"><input type="checkbox" id="set-pad-enabled"><span>Use gamepad</span></label>
    <label class="set-row" for="set-pad-deadzone"><span>Stick dead zone <output id="set-pad-deadzone-val"></output></span>
      <input type="range" id="set-pad-deadzone" min="0.05" max="0.4" step="0.01"></label>
    <label class="set-row" for="set-pad-sens"><span>Stick sensitivity <output id="set-pad-sens-val"></output></span>
      <input type="range" id="set-pad-sens" min="0.3" max="2" step="0.05"></label>
    <label class="set-row check" for="set-pad-invy"><input type="checkbox" id="set-pad-invy"><span>Invert stick vertical</span></label>
    <label class="set-row check" for="set-pad-invx"><input type="checkbox" id="set-pad-invx"><span>Invert stick horizontal</span></label>
    <div class="menu-h kb-head">KEYBOARD <button class="icon-btn small" id="btn-controls-reset" type="button">RESET KEYS</button></div>
    <p class="set-note">Select a key, then press the new key. <kbd>ESC</kbd> cancels, <kbd>DEL</kbd> clears the slot.</p>
    <div class="kb-status" id="kb-status" role="status" aria-live="polite"></div>
    <div class="kb-list" id="kb-list"></div>`;
  U.list = root.querySelector('#kb-list');
  U.status = root.querySelector('#kb-status');

  const pad = (k, v) => update({ gamepad: { ...getSettings().gamepad, [k]: v } });
  root.querySelector('#set-pad-enabled').addEventListener('change', (e) => pad('enabled', e.target.checked));
  root.querySelector('#set-pad-invy').addEventListener('change', (e) => pad('invertY', e.target.checked));
  root.querySelector('#set-pad-invx').addEventListener('change', (e) => pad('invertX', e.target.checked));
  root.querySelector('#set-pad-deadzone').addEventListener('input', (e) => pad('deadzone', Number(e.target.value)));
  root.querySelector('#set-pad-sens').addEventListener('input', (e) => pad('sensitivity', Number(e.target.value)));
  root.querySelector('#btn-controls-reset').addEventListener('click', () => {
    stopCapture();
    update({ bindings: defaultBindings(), gamepad: { ...DEFAULT_GAMEPAD } });
    say('Keys and gamepad options are back to their defaults.');
  });
  U.list.addEventListener('click', onListClick);
  U.status.addEventListener('click', onStatusClick);
  syncControlsUI();
}

/** Refresh every control from state.settings (after any settings change). */
export function syncControlsUI() {
  if (!U.root) return;
  const s = U.getSettings(), g = s.gamepad;
  const set = (id, prop, v) => { const el = U.root.querySelector('#' + id); if (el && el[prop] !== v) el[prop] = v; };
  set('set-pad-enabled', 'checked', g.enabled);
  set('set-pad-invy', 'checked', g.invertY);
  set('set-pad-invx', 'checked', g.invertX);
  set('set-pad-deadzone', 'value', String(g.deadzone));
  set('set-pad-sens', 'value', String(g.sensitivity));
  U.root.querySelector('#set-pad-deadzone-val').textContent = Math.round(g.deadzone * 100) + '%';
  U.root.querySelector('#set-pad-sens-val').textContent = g.sensitivity.toFixed(2) + '\u00D7';
  syncPadStatus();
  renderList(s.bindings);
}

export function syncPadStatus() {
  const el = U.root && U.root.querySelector('#set-pad-status');
  if (!el) return;
  const id = gamepadId();
  el.textContent = id ? `Connected: ${id.slice(0, 60)}` : 'No gamepad detected. Connect one and press any button.';
}

function renderList(b) {
  const missing = new Set(unboundActions(b));
  let html = '', group = '';
  for (const a of ACTIONS) {
    if (a.group !== group) { group = a.group; html += `<div class="kb-group">${esc(group.toUpperCase())}</div>`; }
    const keys = b[a.id] || [];
    let slots = '';
    for (let i = 0; i < MAX_KEYS_PER_ACTION; i++) {
      const code = keys[i];
      const waiting = U.pending && U.pending.id === a.id && U.pending.slot === i;
      const text = waiting ? 'PRESS A KEY' : code ? keyLabel(code) : (i === 0 ? 'NONE' : '+');
      const label = `${a.label}, key ${i + 1}: ${waiting ? 'waiting for a key' : code ? keyLabel(code) : 'not set'}. Activate to change.`;
      slots += `<button type="button" class="kb-key${waiting ? ' waiting' : ''}${code ? '' : ' empty'}" data-act="${a.id}" data-slot="${i}" aria-label="${esc(label)}">${esc(text)}</button>`;
    }
    const warn = missing.has(a.id) ? '<span class="kb-warn">\u25B2 NO KEY</span>' : '';
    html += `<div class="kb-row${missing.has(a.id) ? ' unbound' : ''}"><span class="kb-label">${esc(a.label)}${warn}</span><span class="kb-slots">${slots}</span></div>`;
  }
  const focused = document.activeElement && U.list.contains(document.activeElement) ? [document.activeElement.dataset.act, document.activeElement.dataset.slot] : null;
  U.list.innerHTML = html;
  if (focused) { const el = U.list.querySelector(`[data-act="${focused[0]}"][data-slot="${focused[1]}"]`); if (el) el.focus(); }
}

function say(text, actions = '') { U.status.innerHTML = text ? `<span>${esc(text)}</span>${actions}` : ''; }

function stopCapture() {
  if (U.cancel) U.cancel();
  U.cancel = null; U.pending = null;
}

function onListClick(e) {
  const btn = e.target.closest('.kb-key');
  if (!btn) return;
  const id = btn.dataset.act, slot = Number(btn.dataset.slot);
  stopCapture();
  U.pending = { id, slot };
  say(`Press a key for "${actionById(id).label}".`);
  renderList(U.getSettings().bindings);
  U.cancel = captureNextKey((code) => onCaptured(id, slot, code));
}

function onCaptured(id, slot, code) {
  U.cancel = null;
  const b = U.getSettings().bindings;
  if (code === 'Escape') { U.pending = null; say('Unchanged.'); renderList(b); return; }
  if (code === 'Delete') {
    U.pending = null; U.update({ bindings: clearBinding(b, id, slot) });
    say(`Cleared key ${slot + 1} of "${actionById(id).label}".`); return;
  }
  if (RESERVED.has(code)) { U.pending = null; say(`${keyLabel(code)} is reserved (Esc, Enter, F1 and Tab keep their meaning).`); renderList(b); return; }
  const r = assignBinding(b, id, slot, code);
  if (r.ok) { U.pending = null; U.update({ bindings: r.bindings }); say(`"${actionById(id).label}" is now ${keyLabel(code)}.`); return; }
  if (r.conflict) {
    U.pending = { id, slot, code, conflict: r.conflict };
    say(`\u25B2 ${keyLabel(code)} is already used by "${actionById(r.conflict).label}".`,
      ' <button type="button" class="icon-btn small" data-kb="replace">USE IT HERE</button> <button type="button" class="icon-btn small" data-kb="cancel">CANCEL</button>');
    const rep = U.status.querySelector('[data-kb="replace"]'); if (rep) rep.focus();
    return;
  }
  U.pending = null; say(`${code} cannot be bound.`); renderList(b);
}

function onStatusClick(e) {
  const b = e.target.closest('[data-kb]');
  if (!b || !U.pending || !U.pending.conflict) return;
  const p = U.pending; U.pending = null;
  if (b.dataset.kb === 'replace') {
    const r = assignBinding(U.getSettings().bindings, p.id, p.slot, p.code, { steal: true });
    U.update({ bindings: r.bindings });
    const left = (r.bindings[p.conflict] || []).length;
    say(`"${actionById(p.id).label}" is now ${keyLabel(p.code)}.${left ? '' : ` \u25B2 "${actionById(p.conflict).label}" has no key now.`}`);
  } else { say('Unchanged.'); renderList(U.getSettings().bindings); }
  const back = U.list.querySelector(`[data-act="${p.id}"][data-slot="${p.slot}"]`); if (back) back.focus();
}

/** Closing the settings dialog abandons a rebinding in progress. */
export function cancelControlsCapture() { if (U.pending) { stopCapture(); say(''); if (U.root) renderList(U.getSettings().bindings); } }
