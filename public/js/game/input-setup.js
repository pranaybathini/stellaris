// Wires the input layer to the settings and the frame loop: binding table -> key router, gamepad options and polling,
// the Settings > Controls section, and the flight manual's key list (generated from the live bindings).
import { helpRows } from './input-bindings.js';
import { GAMEPAD_HELP } from './input-gamepad.js';
import { onGamepadChange, pollGamepad, setBindings, setGamepadOptions } from './input-router.js';
import { initControlsUI, syncControlsUI, syncPadStatus } from './input-controls-ui.js';

const esc = (v) => String(v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/** Flight manual key list: one row per action with its current keys, then the fixed keys, gamepad and touch. */
export function renderHelp(bindings) {
  const grid = document.getElementById('help-keys');
  if (!grid) return;
  let html = '', group = '';
  for (const r of helpRows(bindings)) {
    if (r.group !== group) { group = r.group; html += `<div class="keybind-group">${esc(group.toUpperCase())}</div>`; }
    const unbound = r.keys === 'UNBOUND';
    html += `<div class="keybind-item${unbound ? ' unbound' : ''}"${r.id ? ` data-action="${r.id}"` : ''}><span>${esc(r.label)}</span><span class="kbd">${unbound ? '\u25B2 ' : ''}${esc(r.keys)}</span></div>`;
  }
  html += '<div class="keybind-group">GAMEPAD</div>';
  for (const [k, v] of GAMEPAD_HELP) html += `<div class="keybind-item"><span>${esc(v)}</span><span class="kbd">${esc(k)}</span></div>`;
  html += '<div class="keybind-group">TOUCH</div>'
    + '<div class="keybind-item"><span>Pitch and yaw</span><span class="kbd">LEFT STICK</span></div>'
    + '<div class="keybind-item"><span>Throttle lever (drag; the bottom fifth is reverse)</span><span class="kbd">RIGHT SLIDER</span></div>';
  grid.innerHTML = html;
}

export function initInput({ state, hooks, updateSettings, onSettingsChange, toast }) {
  const s = state.settings;
  setBindings(s.bindings);
  setGamepadOptions(s.gamepad);
  initControlsUI({ getSettings: () => state.settings, update: updateSettings });
  renderHelp(s.bindings);
  onSettingsChange((st, changed) => {
    if (changed.includes('bindings')) { setBindings(st.bindings); renderHelp(st.bindings); }
    if (changed.includes('gamepad')) setGamepadOptions(st.gamepad);
    if (changed.includes('bindings') || changed.includes('gamepad')) syncControlsUI();
  });
  onGamepadChange((id) => {
    syncPadStatus();
    if (toast) toast(id ? `Gamepad connected: ${id.slice(0, 48)}` : 'Gamepad disconnected', id ? 'safe' : 'caution');
  });
  if (typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function') {
    hooks.update.push(() => { pollGamepad(); });
  }
}
