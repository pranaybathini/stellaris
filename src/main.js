// Entry point: boot the game, the HUD and the menus, and expose a small API for automated tests.
import { Game, ARENA, systemById } from './game/game.js';
import { Hud } from './ui/hud.js';
import { Screens } from './ui/screens.js';

const canvas = document.getElementById('gl');
const boot = document.getElementById('boot');

function fail(err) {
  console.error(err);
  const sub = boot.querySelector('.boot-sub');
  sub.style.animation = 'none';
  const noGL = /webgl|context/i.test(String(err && err.message));
  sub.textContent = noGL ? 'THIS BROWSER COULD NOT START WEBGL. TURN ON HARDWARE ACCELERATION OR TRY ANOTHER BROWSER.'
    : 'FLIGHT SYSTEMS FAILED TO START: ' + String(err && err.message || err).toUpperCase().slice(0, 160);
}

const bootStart = performance.now();
let game;
try {
  game = new Game(canvas);
} catch (err) {
  fail(err);
  throw err;
}

// Fill the title screen with the current system's rocks.
game.asteroids.build(systemById(game.systemId), ARENA);

const hud = new Hud(game);
const screens = new Screens(game, hud);
game.on('frame', (dt) => hud.update(dt));

// In a fight, clicking the screen takes pointer lock for mouse flight.
canvas.addEventListener('mousedown', () => {
  if (game.mode === 'combat' && !game.paused && game.player.alive && !game.input.pointerLocked && !screens.isTouch) game.input.requestLock();
});
// Audio can only start after a gesture.
addEventListener('pointerdown', () => game.audio.init(), { once: true });
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.mode === 'combat' && game.player.alive && !game.paused) game.setPaused(true);
});

game.start();
const bootMs = Math.round(performance.now() - bootStart);
console.info(`[stellaris] started in ${bootMs} ms`);
requestAnimationFrame(() => requestAnimationFrame(() => boot.classList.add('gone')));
setTimeout(() => boot.remove(), 1200);

// Test and benchmark hooks. Harmless for players.
window.STELLARIS = {
  game,
  bootMs,
  state() {
    const p = game.player;
    return {
      mode: game.mode, paused: game.paused, fps: game.stats.fps, frameMs: game.stats.frameMs, drawCalls: game.stats.drawCalls,
      frames: game.stats.frames, quality: game.r.presetName, resolutionScale: game.r.quality.scale,
      enemies: game.enemies.alive, score: game.score || 0, kills: game.kills || 0,
      wave: game.director ? game.director.waveIndex + 1 : 0, waves: game.director ? game.director.totalWaves : 0,
      player: { alive: p.alive, hull: p.hull, shield: p.shield, missiles: p.missiles, speed: p.speed, locked: p.locked, target: p.target ? p.target.def.name : null },
      shots: game.weapons.shots, system: game.systemId
    };
  },
  /** Drop straight into a sector without the hyperspace jump. */
  startSector(id = 'SOLARIS') {
    if (!game.progress.unlocked.includes(id)) game.progress.unlocked.push(id);
    if (game.mode === 'hangar') game.leaveHangar();
    game.loadSector(id);
    game.beginSector();
  },
  jump: (id = 'SOLARIS') => game.jump(id),
  skipJump: () => game.skipJump(),
  godMode(on = true) { game.godMode = on; },
  killAll: () => game.killAll(),
  setQuality: (q) => game.setQuality(q),
  screens
};
