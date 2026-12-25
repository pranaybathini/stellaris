// Career entry: boots once window.STELLARIS exists (main.js publishes it at the end of its boot), then attaches the
// career runtime (hooks.update) and its DOM. Safe to import more than once and from any point of the page load.
import { initCareer } from './career.js';
import { initCareerUI } from './ui.js';

function storage() { try { return window.localStorage; } catch (e) { return null; } }

function boot() {
  const S = window.STELLARIS;
  if (!S || !S.hooks || !S.state) return false;
  if (S.career) return true;
  try {
    initCareer(S, storage());
    initCareerUI(S);
  } catch (e) {
    console.error('[career] failed to start; the game runs without it', e);
  }
  return true;
}

if (typeof window !== 'undefined' && !boot()) {
  let tries = 0;
  const t = setInterval(() => { if (boot() || ++tries > 600) clearInterval(t); }, 50);
}
