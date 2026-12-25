// Hyperspace FX (velocity streaks, tunnel) and the 8-stage hyperdrive sequence data.
import { THREE } from '../engine/three.js';

const STREAK_RGB = [0x8f / 255, 0xa6 / 255, 0xc2 / 255];   // sRGB; the line shader linearises vertex colours

/** Alpha multiplier the lighting director applies to the streak lines during a jump (they never fill the frame). */
export const HYPER_STREAK_GAIN = 0.55;

/**
 * Opacity of the DOM #hyperspace-flash veil. No flash at the threshold (stage 4); a soft veil peaking at 0.3 on
 * exit (stage 7); none with reduced motion (the lighting director lifts exposure briefly instead).
 * p is the stage progress 0..1.
 */
export function hyperFlashOpacity(stage, p, reducedMotion = false) {
  if (reducedMotion || stage !== 7) return 0;
  const x = Math.min(1, Math.max(0, Number(p) || 0));
  return Math.round(Math.sin(x * Math.PI) * 0.3 * 1000) / 1000;
}

// Create Dynamic 3D Line Streak System for High-Speed Boost & Hyperspace Filaments
export function buildStreakSystem(count = 950) {
  const geom = new THREE.BufferGeometry();
  const pos = new Float32Array(count * 6); // 2 vertices per line
  const col = new Float32Array(count * 6);
  const seeds = [];

  for (let i = 0; i < count; i++) {
    // Cylindrical distribution around flight axis with clear central corridor
    const angle = Math.random() * Math.PI * 2;
    const r = 4.5 + Math.pow(Math.random(), 1.3) * 85.0;
    const z = (Math.random() * 2 - 1) * 260.0;
    seeds.push({
      x: Math.cos(angle) * r,
      y: Math.sin(angle) * r,
      z: z,
      speedMult: 0.65 + Math.random() * 0.9,
      hue: Math.random()
    });

    // Starlight streaks: one cool grey-blue #8FA6C2, head bright, tail fading to nothing.
    // About 40 % of the lines stay dark so the corridor reads sparse; brightness varies per streak.
    const k = Math.random() < 0.4 ? 0 : 0.35 + Math.random() * 0.65;
    col[i * 6] = STREAK_RGB[0] * k; col[i * 6 + 1] = STREAK_RGB[1] * k; col[i * 6 + 2] = STREAK_RGB[2] * k;
    col[i * 6 + 3] = 0; col[i * 6 + 4] = 0; col[i * 6 + 5] = 0;
  }

  geom.positions = pos;
  geom.colors = col;
  const lines = new THREE.Points(geom, new THREE.Material());
  lines.userData.isLineStreaks = true;
  lines.userData.seeds = seeds;
  lines.userData.alpha = 0.0;
  lines.visible = false;
  return lines;
}

// Update 3D Line Streaks in world space aligned with ship orientation & velocity
export function updateStreakSystem(streakObj, shipPos, shipQuat, dt, streakLength, speedFactor, alpha) {
  if (alpha <= 0.01) {
    streakObj.visible = false;
    return;
  }
  streakObj.visible = true;
  streakObj.userData.alpha = Math.min(1.0, alpha);

  const seeds = streakObj.userData.seeds;
  const pos = streakObj.geometry.positions;
  const vHead = new THREE.Vector3();
  const vTail = new THREE.Vector3();

  for (let i = 0; i < seeds.length; i++) {
    const s = seeds[i];
    s.z += dt * speedFactor * s.speedMult;
    if (s.z > 60.0) s.z -= 320.0;

    const len = streakLength * s.speedMult;
    vHead.set(s.x, s.y, s.z).applyQuaternion(shipQuat).add(shipPos);
    vTail.set(s.x, s.y, s.z - len).applyQuaternion(shipQuat).add(shipPos);

    const idx = i * 6;
    pos[idx]     = vHead.x; pos[idx + 1] = vHead.y; pos[idx + 2] = vHead.z;
    pos[idx + 3] = vTail.x; pos[idx + 4] = vTail.y; pos[idx + 5] = vTail.z;
  }
  streakObj.geometry.needsUpdate = true;
}

// Build 3D Hyperspace Tunnel Mesh
export function buildHyperspaceTunnel() {
  const geom = new THREE.CylinderGeometry(26, 18, 420, 36, true);
  const mat = new THREE.Material({
    type: 'tunnel',
    color: 0x8fa6c2,      // dark corridor lit by passing bands; accent is set to the destination star's colour
    accentColor: 0xdfe8f5,
    opacity: 0.85,
    transparent: true,
    additive: true
  });
  const mesh = new THREE.Mesh(geom, mat);
  mesh.rotation.x = Math.PI / 2;
  mesh.visible = false;
  return mesh;
}

export const HYPERSPACE_STAGES = [
  { id: 1, tStart: 0.0,  tEnd: 2.2,  title: 'Stage 1: Destination lock',   desc: 'Aligning jump vector and locking the nav beacon', cancellable: true },
  { id: 2, tStart: 2.2,  tEnd: 4.5,  title: 'Stage 2: Drive ignition',     desc: 'Jump coils charging, hull conduits online', cancellable: true },
  { id: 3, tStart: 4.5,  tEnd: 7.0,  title: 'Stage 3: Acceleration',       desc: 'Approaching the jump threshold, starlight shifting ahead', cancellable: true },
  { id: 4, tStart: 7.0,  tEnd: 8.6,  title: 'Stage 4: Jump threshold',     desc: 'Entering the corridor, point of no return', cancellable: false },
  { id: 5, tStart: 8.6,  tEnd: 13.8, title: 'Stage 5: Hyperspace transit', desc: 'Superluminal transit in progress', cancellable: false },
  { id: 6, tStart: 13.8, tEnd: 16.0, title: 'Stage 6: Arrival preparation', desc: 'Destination mass detected, decelerating', cancellable: false },
  { id: 7, tStart: 16.0, tEnd: 17.5, title: 'Stage 7: Corridor exit',      desc: 'Leaving the corridor', cancellable: false },
  { id: 8, tStart: 17.5, tEnd: 18.6, title: 'Stage 8: Arrival',            desc: 'Normal-space propulsion restored, telemetry online', cancellable: false }
];
