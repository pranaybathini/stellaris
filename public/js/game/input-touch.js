// Touch flight controls (markup #touch-controls in game.html): virtual stick (pitch/yaw), throttle slider, hold buttons
// for boost and brake, taps for gear, camera and hyperdrive. Every control is tracked by its own pointer id, so a thumb
// on the stick and one on BOOST work together, and releasing one never resets the other.
import { canonicalCode } from './input-bindings.js';
import { emitKey, setStick, tapAction } from './input-router.js';

export const THROTTLE_MIN = -0.25, THROTTLE_MAX = 1; // the lever's range (flight.js updateLever)

/** Slider position (0 bottom .. 1 top) <-> lever value. Zero sits at 20 % of the track so reverse is a short stretch. */
export const leverFromSlider = (f) => THROTTLE_MIN + Math.max(0, Math.min(1, f)) * (THROTTLE_MAX - THROTTLE_MIN);
export const sliderFromLever = (l) => (Math.max(THROTTLE_MIN, Math.min(THROTTLE_MAX, l)) - THROTTLE_MIN) / (THROTTLE_MAX - THROTTLE_MIN);

/** Stick deflection from a pointer position and the zone rect: [x, y] in −1..1, clamped to the ring. */
export function stickFromPointer(px, py, rect, nub = 16) {
  const cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2, maxR = Math.max(1, rect.width / 2 - nub);
  let dx = px - cx, dy = py - cy;
  const d = Math.hypot(dx, dy);
  if (d > maxR) { dx = dx / d * maxR; dy = dy / d * maxR; }
  return [dx / maxR, dy / maxR, dx, dy];
}

export function initTouchControls({ state, hooks, onHyper, onCamera }) {
  const zone = document.getElementById('touch-joystick');
  const nub = document.getElementById('touch-nub');
  if (!zone || !nub) return;

  // ---- stick
  let stickId = null;
  const moveStick = (e) => {
    const [x, y, dx, dy] = stickFromPointer(e.clientX, e.clientY, zone.getBoundingClientRect());
    nub.style.transform = `translate(${dx}px, ${dy}px)`;
    setStick('touch', x, y, true);
  };
  const endStick = () => { stickId = null; nub.style.transform = 'translate(0px, 0px)'; setStick('touch', 0, 0, false); zone.classList.remove('live'); };
  zone.addEventListener('pointerdown', (e) => {
    stickId = e.pointerId; zone.classList.add('live');
    try { zone.setPointerCapture(e.pointerId); } catch (err) { /* old browsers */ }
    moveStick(e); e.preventDefault();
  });
  zone.addEventListener('pointermove', (e) => { if (e.pointerId === stickId) moveStick(e); });
  for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) zone.addEventListener(t, (e) => { if (e.pointerId === stickId) endStick(); });

  // ---- throttle slider (vertical, role=slider; arrow keys work too)
  const track = document.getElementById('touch-throttle');
  const thumb = document.getElementById('touch-throttle-thumb');
  const fill = document.getElementById('touch-throttle-fill');
  const valEl = document.getElementById('touch-throttle-val');
  let thrId = null, lastShown = NaN;
  const setFromPointer = (e) => {
    const r = track.getBoundingClientRect();
    state.throttle = leverFromSlider(1 - (e.clientY - r.top) / Math.max(1, r.height));
    // snap to zero near the detent so a full stop is easy to hit with a thumb
    if (Math.abs(state.throttle) < 0.03) state.throttle = 0;
    showThrottle();
  };
  const showThrottle = () => {
    const l = Number.isFinite(state.throttle) ? state.throttle : 0;
    if (l === lastShown || !track) return;
    lastShown = l;
    const f = sliderFromLever(l), zero = sliderFromLever(0);
    thumb.style.bottom = `calc(${(f * 100).toFixed(1)}% - 14px)`;
    fill.style.bottom = (Math.min(f, zero) * 100).toFixed(1) + '%';
    fill.style.height = (Math.abs(f - zero) * 100).toFixed(1) + '%';
    fill.classList.toggle('rev', l < 0);
    const pct = Math.round(Math.abs(l) * 100);
    const text = l < 0 ? `REV ${pct}%` : `${pct}%`;
    valEl.textContent = text;
    track.setAttribute('aria-valuenow', String(Math.round(l * 100)));
    track.setAttribute('aria-valuetext', l < 0 ? `Reverse ${pct} percent` : `${pct} percent`);
  };
  if (track) {
    track.addEventListener('pointerdown', (e) => {
      thrId = e.pointerId;
      try { track.setPointerCapture(e.pointerId); } catch (err) { /* old browsers */ }
      setFromPointer(e); e.preventDefault();
    });
    track.addEventListener('pointermove', (e) => { if (e.pointerId === thrId) setFromPointer(e); });
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) track.addEventListener(t, (e) => { if (e.pointerId === thrId) thrId = null; });
    track.addEventListener('keydown', (e) => {
      const step = e.code === 'ArrowUp' || e.code === 'ArrowRight' ? 0.05 : e.code === 'ArrowDown' || e.code === 'ArrowLeft' ? -0.05 : 0;
      if (!step) return;
      e.preventDefault(); e.stopPropagation();
      state.throttle = Math.max(THROTTLE_MIN, Math.min(THROTTLE_MAX, Math.round((state.throttle + step) * 20) / 20));
      showThrottle();
    });
    hooks.update.push(() => { if (state.mode === 'flight') showThrottle(); });
  }

  // ---- hold buttons: release on up, cancel and capture loss, so nothing stays latched
  const hold = (el, code) => {
    if (!el) return;
    let id = null;
    const up = (e) => { if (id === null || (e && e.pointerId !== undefined && e.pointerId !== id)) return; id = null; el.classList.remove('held'); emitKey('keyup', code); };
    el.addEventListener('pointerdown', (e) => {
      id = e.pointerId; el.classList.add('held');
      try { el.setPointerCapture(e.pointerId); } catch (err) { /* old browsers */ }
      emitKey('keydown', code); e.preventDefault();
    });
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(t, up);
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  };
  hold(document.getElementById('touch-btn-boost'), canonicalCode('boost'));
  hold(document.getElementById('touch-btn-brake'), canonicalCode('brake'));

  const tap = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
  tap('touch-btn-hyper', onHyper);
  tap('touch-btn-cam', onCamera);
  tap('touch-btn-gear', () => tapAction('gear'));

  const reset = () => { if (stickId !== null) endStick(); };
  window.addEventListener('blur', reset);
  document.addEventListener('visibilitychange', () => { if (document.hidden) reset(); });
}
