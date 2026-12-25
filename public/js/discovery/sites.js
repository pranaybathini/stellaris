// The discoveries built in the world: where each one sits, how it is found and what it says. Pure data plus placement
// math (no engine imports), so the placement rules are unit-tested. Distances in metres, sim frame (ARCHITECTURE.md).
// The other discoveries in gameplay/journal.js have no site yet; the journal lists them as unconfirmed rumours.

const KM = 1000;

/**
 * anchor.kind:
 *  'ring'    in the planet's ring plane at radius r (m from the centre), on the side facing `face`
 *  'surface' on the surface (true radius), facing `face`; the site frame has +y up and the runway/long axis on +x
 *  'drift'   at altitude alt above the surface, circling the north pole at polar angle `colat` (rad), speed m/s
 * face: { home: weight toward the system origin (where Kestrel and the jump arrival are), sun: weight toward the star,
 *         night: weight away from the star, up: weight toward the body's +y }
 * Ranges: clue (from the body centre; the clue is heard on entering it), signal (from the site; the HUD bearing shows
 * inside it, or anywhere in the system with Deep-Space Sensors), find (stage 1), scan (hold it in the nose cone).
 */
export const SITES = [
  {
    id: 'ring-hermit', sys: 'SOLARIS', body: 'Thalassa IV', model: 'hermit',
    anchor: { kind: 'ring', r: 21900 * KM }, face: { home: 1, sun: 0.6 },
    clueRange: 60000 * KM, signalRange: 30000 * KM, findRange: 8 * KM, scanRange: 2.5 * KM, scanSeconds: 6, coneDeg: 10,
    marker: 'SONG BEACON', target: 'HOLLOW BOULDER', speaker: 'OPEN CHANNEL',
    clue: 'A looping beacon on an old harbour frequency, out at the edge of the Thalassa rings. It plays a children\'s song.',
    found: 'A boulder the size of a frigate, hollowed out. A docking light burns inside it. Hold it in your sights to scan.',
    story: [
      'The boulder is a home. Someone cut a cabin into the ice and silicate, wired it to a fuel cell and lived here for forty years.',
      'The hermit\'s logbook is still running: every storm that crossed Azure since the first harbour was built, tracked by eye through a telescope and written down by hand.',
      'The last entry says the song was for a daughter in Nerath who never came. The harbour guild will take the storm tracks; your HUD can now forecast Azure storms.',
    ],
  },
  {
    id: 'vespera-scar', sys: 'SOLARIS', body: 'Vespera Minor', model: 'runway',
    anchor: { kind: 'surface' }, face: { home: 0.8, sun: 1 },
    clueRange: 20000 * KM, signalRange: 15000 * KM, findRange: 30 * KM, scanRange: 6 * KM, scanSeconds: 6, coneDeg: 10,
    marker: 'LINEAR ANOMALY', target: 'CONTROL BUNKER', speaker: 'SCANNER',
    clue: 'Survey return from Vespera Minor: a straight line, kilometres long, across the floor of a crater. Craters do not make straight lines.',
    found: 'A runway under the regolith, six kilometres of it, with a bunker at its side. Scan the bunker.',
    story: [
      'A Concord War runway, laid in the crater so that nothing on Thalassa could see it. Dust has buried all but its spine.',
      'The control bunker kept power for a century. Its last order is still on the board, timestamped the night the war ended:',
      '"Hold the quiet route." Nobody came back to cancel it.',
    ],
  },
  {
    id: 'hyperion-chime', sys: 'SOLARIS', body: 'Hyperion VII', model: 'probe',
    anchor: { kind: 'drift', alt: 55 * KM, colat: 0.06, speed: 60 }, face: { home: 1 },
    clueRange: 40000 * KM, signalRange: 25000 * KM, findRange: 60 * KM, scanRange: 5 * KM, scanSeconds: 5, coneDeg: 10,
    marker: 'RHYTHMIC STATIC', target: 'WEATHER PROBE', speaker: 'SCANNER',
    clue: 'The static off Hyperion VII has a rhythm: four beats and a rest, from somewhere over the north pole.',
    found: 'A balloon probe riding the polar jet, still chiming its telemetry. Match its drift and scan it.',
    story: [
      'A Concord weather probe, launched to map the jet streams before the corridor opened. Its envelope has been patched by its own repair arm a hundred times.',
      'Its archive holds the corridor\'s first relay chain: six beacons, hand-placed, three of them never found.',
      'The relay map is now in your navigation records.',
    ],
  },
  {
    id: 'meridian-eye', sys: 'PROXIMA', body: 'Meridian Prime', model: 'observatory',
    anchor: { kind: 'surface', night: 18 }, face: { home: 1 },
    clueRange: 75000 * KM, signalRange: 30000 * KM, findRange: 50 * KM, scanRange: 8 * KM, scanSeconds: 6, coneDeg: 10,
    marker: 'NIGHT-SIDE LIGHT', target: 'OBSERVATORY', speaker: 'SCANNER',
    clue: 'A light on the night side of Meridian Prime, just past the terminator, where nobody has ever lived.',
    found: 'A dome and an antenna field under the aurora, every window lit. Scan the dome.',
    story: [
      'An automated aurora observatory. Its builders left no names, only a maintenance schedule it has kept for seventy years.',
      'It has learned the star: every Proxima flare starts as a ripple in the aurora ten minutes before it reaches orbit.',
      'Its warnings now reach your HUD, and every pilot\'s in Proxima.',
    ],
  },
  {
    id: 'cronus-ferryman', sys: 'CRONUS', body: 'Cronus VI', model: 'ark',
    anchor: { kind: 'ring', r: 27000 * KM }, face: { home: 1, sun: 0.5 },
    clueRange: 80000 * KM, signalRange: 40000 * KM, findRange: 15 * KM, scanRange: 4 * KM, scanSeconds: 8, coneDeg: 10,
    marker: 'MASS IN THE GAP', target: 'DERELICT ARK', speaker: 'SCANNER',
    clue: 'Rhea IX\'s orbit is off by a few metres a day. Something massive in the Cronus VI ring plane is pulling on it.',
    found: 'A ship four hundred metres long, adrift in the ring gap, its hold lights still on. Scan the hull.',
    story: [
      'A Concord ark. Its drive died on the way out; the crew rode the ring for two years and then took the shuttles home.',
      'They left the hold lit so the next ship would know where to look. Nobody looked.',
      'The ark\'s manifest is logged with the Sanctum archive under your name.',
    ],
  },
];

export const siteById = (id) => SITES.find((s) => s.id === id) || null;
export const sitesIn = (sys) => SITES.filter((s) => s.sys === sys);

// ------------------------------------------------------------------ placement (vectors are [x, y, z])

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const addS = (a, b, k) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Preferred direction from the body centre for a site, from its `face` weights (unit vector). */
export function faceDirection(face, bodyPos, homePos, starPos) {
  const home = norm(sub(homePos, bodyPos)), sun = norm(sub(starPos, bodyPos));
  let d = [0, 0, 0];
  if (face.home) d = addS(d, home, face.home);
  if (face.sun) d = addS(d, sun, face.sun);
  if (face.night) d = addS(d, sun, -face.night);
  if (face.up) d = addS(d, [0, 1, 0], face.up);
  return norm(Math.hypot(...d) < 1e-9 ? home : d);
}

/**
 * A night-side direction `pastDeg` beyond the terminator, on the meridian facing home: the star is below the local
 * horizon by pastDeg there.
 */
export function nightDirection(bodyPos, homePos, starPos, pastDeg) {
  const sun = norm(sub(starPos, bodyPos)), home = norm(sub(homePos, bodyPos));
  let perp = sub(home, [sun[0] * dot(home, sun), sun[1] * dot(home, sun), sun[2] * dot(home, sun)]);
  if (Math.hypot(...perp) < 1e-6) perp = cross(sun, [0, 1, 0]);
  perp = norm(perp);
  const a = pastDeg * Math.PI / 180; // angle beyond 90 degrees from the subsolar point
  return norm(addS([perp[0] * Math.cos(a), perp[1] * Math.cos(a), perp[2] * Math.cos(a)], sun, -Math.sin(a)));
}

/**
 * Pick the ring azimuth whose position is closest to direction `desired`. `toPlanet(az)` maps an azimuth to a unit
 * direction from the planet centre (the ring's own transform). Returns radians.
 */
export function chooseAzimuth(toPlanet, desired, steps = 720) {
  let best = 0, bestDot = -Infinity;
  for (let i = 0; i < steps; i++) {
    const az = i / steps * Math.PI * 2, d = toPlanet(az), c = dot(d, desired);
    if (c > bestDot) { bestDot = c; best = az; }
  }
  return best;
}

/** Drift position of a polar probe at time t (s): unit direction from the body centre (body frame, +y north). */
export function driftDirection(anchor, phase0, t) {
  const R = anchor.radius || 1, rho = (R + anchor.alt) * Math.sin(anchor.colat);
  const phi = phase0 + (anchor.speed / Math.max(1, rho)) * t;
  return [Math.sin(anchor.colat) * Math.cos(phi), Math.cos(anchor.colat), Math.sin(anchor.colat) * Math.sin(phi)];
}

/** Azimuth on the polar circle nearest the given direction (so the drift starts on the home side). */
export const phaseToward = (dir) => Math.atan2(dir[2], dir[0]);

// ------------------------------------------------------------------ the planet mesh facets

/**
 * Distance from the centre to the faceted planet mesh (SphereGeometry(R, W, H), triangles (a, b, a+1), (b, b+1, a+1))
 * along unit direction d. The sim's ground is the true sphere R; the mesh sits below it between vertices, by up to
 * R·(1 − cos(π/W)). Terrain patches blend from R at a site down to this, so they meet the planet without a step.
 */
export function facetRadius(d, R, W = 128, H = 96) {
  const theta = Math.acos(Math.max(-1, Math.min(1, d[1])));
  let phi = Math.atan2(d[2], -d[0]); if (phi < 0) phi += Math.PI * 2;
  const j = Math.min(H - 1, Math.floor(theta / Math.PI * H)), i = Math.min(W - 1, Math.floor(phi / (Math.PI * 2) * W));
  const v = (ii, jj) => { const t = jj / H * Math.PI, p = ii / W * Math.PI * 2; return [-Math.cos(p) * Math.sin(t) * R, Math.cos(t) * R, Math.sin(p) * Math.sin(t) * R]; };
  const a = v(i, j), b = v(i, j + 1), a1 = v(i + 1, j), b1 = v(i + 1, j + 1);
  let best = Infinity;
  for (const [p, q, r] of [[a, b, a1], [b, b1, a1]]) {
    const t = rayTriangle(d, p, q, r);
    if (t !== null && t < best) best = t;
  }
  if (best === Infinity) { // degenerate (pole) quad: use the plane of the non-degenerate corners
    const n = norm(cross(sub(b, a), sub(a1, a))), den = dot(n, d);
    best = Math.abs(den) > 1e-9 ? dot(n, a) / den : R;
  }
  return Math.min(R, best);
}

function rayTriangle(d, p, q, r) { // ray from the origin along d; Möller–Trumbore with a small edge tolerance
  const e1 = sub(q, p), e2 = sub(r, p), h = cross(d, e2), a = dot(e1, h);
  if (Math.abs(a) < 1e-12) return null;
  const f = 1 / a, s = [-p[0], -p[1], -p[2]], u = f * dot(s, h);
  if (u < -1e-7 || u > 1 + 1e-7) return null;
  const qv = cross(s, e1), w = f * dot(d, qv);
  if (w < -1e-7 || u + w > 1 + 1e-7) return null;
  const t = f * dot(e2, qv);
  return t > 0 ? t : null;
}

/** Tangent frame at unit surface direction n: { up: n, east, north } with east toward +x-ish (never degenerate). */
export function tangentFrame(n, hint = [0, 1, 0]) {
  let east = cross(hint, n);
  if (Math.hypot(...east) < 1e-6) east = cross([1, 0, 0], n);
  east = norm(east);
  return { up: n, east, north: cross(n, east) };
}
