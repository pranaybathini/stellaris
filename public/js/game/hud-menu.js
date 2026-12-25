// Command menu (rarely used controls, grouped), HUD-mode selector, navigation/scanner panel toggles and the
// mobile hangar drawers. Visibility is driven by classes on <html> so CSS owns the layout.
import { state } from './core.js';
import { onSettingsChange, updateSettings } from './settings.js';

const root = () => document.documentElement;
let menu = null, menuBtn = null, lastFocus = null;

export const menuOpen = () => !!(menu && !menu.hidden);

export function openMenu(anchor) {
  if (!menu) return;
  lastFocus = anchor || document.activeElement;
  menu.hidden = false;
  root().classList.add('menu-open');
  document.querySelectorAll('[aria-controls="cmd-menu"]').forEach((b) => b.setAttribute('aria-expanded', 'true'));
  const first = menu.querySelector('button');
  if (first) first.focus();
}

/** Close the menu. Returns true if it was open. */
export function closeMenu(restoreFocus = false) {
  if (!menuOpen()) return false;
  menu.hidden = true;
  root().classList.remove('menu-open');
  document.querySelectorAll('[aria-controls="cmd-menu"]').forEach((b) => b.setAttribute('aria-expanded', 'false'));
  if (restoreFocus && lastFocus && lastFocus.focus) lastFocus.focus();
  return true;
}

function setPanel(cls, btnId, on) {
  root().classList.toggle(cls, on);
  const b = document.getElementById(btnId);
  if (b) { b.setAttribute('aria-pressed', String(on)); b.classList.toggle('active', on); }
}
/** The planetary navigation panel (nav.js) is hidden in flight until the pilot asks for it (N). */
export const toggleNavPanel = () => setPanel('nav-open', 'btn-toggle-nav', !root().classList.contains('nav-open'));
export const toggleScanner = () => setPanel('scanner-open', 'btn-toggle-scanner', !root().classList.contains('scanner-open'));

/** Close any open hangar drawer. Returns true if one was open. */
export function closeDrawers() {
  let was = false;
  document.querySelectorAll('.drawer.open').forEach((d) => { d.classList.remove('open'); was = true; });
  document.querySelectorAll('[aria-controls^="hangar-"]').forEach((b) => b.setAttribute('aria-expanded', 'false'));
  root().classList.remove('drawer-open');
  return was;
}

function toggleDrawer(id) {
  const d = document.getElementById(id);
  if (!d) return;
  const open = !d.classList.contains('open');
  closeDrawers();
  if (!open) return;
  d.classList.add('open');
  root().classList.add('drawer-open');
  document.querySelectorAll(`[aria-controls="${id}"]`).forEach((b) => b.setAttribute('aria-expanded', 'true'));
}

function syncHudSeg(s) {
  document.querySelectorAll('[data-hud]').forEach((b) => {
    const on = b.dataset.hud === s.hudMode;
    b.setAttribute('aria-checked', String(on));
    b.classList.toggle('active', on);
  });
}

export function initMenus({ setMode, openSettings }) {
  menu = document.getElementById('cmd-menu');
  menuBtn = document.getElementById('btn-menu');
  const toggle = (e) => { e.stopPropagation(); if (menuOpen()) closeMenu(true); else openMenu(e.currentTarget); };
  if (menuBtn) menuBtn.addEventListener('click', toggle);
  document.querySelectorAll('[data-open-menu]').forEach((b) => b.addEventListener('click', toggle));
  // Click outside closes; clicks inside on plain actions close too, toggles keep it open.
  document.addEventListener('pointerdown', (e) => {
    if (!menuOpen() || menu.contains(e.target) || e.target.closest('[aria-controls="cmd-menu"]')) return;
    closeMenu(false);
  });
  if (menu) {
    menu.addEventListener('keydown', (e) => { // arrow keys walk the menu
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      const items = [...menu.querySelectorAll('button')].filter((b) => b.offsetParent !== null);
      const i = items.indexOf(document.activeElement);
      if (i < 0) return;
      e.preventDefault(); e.stopPropagation();
      items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus();
    }, true);
  }

  document.querySelectorAll('[data-hud]').forEach((b) => b.addEventListener('click', () => updateSettings({ hudMode: b.dataset.hud })));
  onSettingsChange(syncHudSeg);
  if (state.settings) syncHudSeg(state.settings);

  const nav = document.getElementById('btn-toggle-nav');
  if (nav) nav.addEventListener('click', toggleNavPanel);
  const sc = document.getElementById('btn-toggle-scanner');
  if (sc) sc.addEventListener('click', toggleScanner);
  document.querySelectorAll('[data-goto]').forEach((b) => b.addEventListener('click', () => { closeMenu(); closeDrawers(); setMode(b.dataset.goto); }));
  const st = document.getElementById('btn-settings');
  if (st) st.addEventListener('click', () => { closeMenu(); openSettings(); });

  document.querySelectorAll('.drawer-toggles [aria-controls]').forEach((b) => b.addEventListener('click', () => toggleDrawer(b.getAttribute('aria-controls'))));
  document.querySelectorAll('[data-drawer-close]').forEach((b) => b.addEventListener('click', closeDrawers));
}
