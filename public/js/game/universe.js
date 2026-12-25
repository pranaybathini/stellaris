// Procedural universe: starfield, asteroid rocks, Thalassa IV and its surface bases, star-system scene builder.
import { THREE } from '../engine/three.js';
import { deckText, G as WG, lamp, metreGroup, palette, part } from './world-kit.js';
import { AZURE, padLayout } from './world-pads.js';
import { buildAzure } from './world-azure.js';
import { buildStations, STATIONS } from './world.js';

// Create 7,500+ Depth-Aware Parallax Starfield
export function buildStarfield(count = 7500, radius = 900) {
  const geom = new THREE.BufferGeometry();
  const pos = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  const ext = new Float32Array(count * 2); // [size, parallax]

  const palette = [
    [0.65, 0.82, 1.00], // Class O/B Blue-white
    [0.92, 0.96, 1.00], // Class A White
    [1.00, 0.95, 0.82], // Class G Yellow-white
    [1.00, 0.80, 0.58], // Class K Orange
    [1.00, 0.62, 0.52]  // Class M Red
  ];

  for (let i = 0; i < count; i++) {
    pos[i * 3]     = (Math.random() * 2 - 1) * radius;
    pos[i * 3 + 1] = (Math.random() * 2 - 1) * radius;
    pos[i * 3 + 2] = (Math.random() * 2 - 1) * radius;

    const c = palette[Math.floor(Math.random() * palette.length)];
    const bright = 0.55 + Math.random() * 0.45;
    col[i * 3]     = c[0] * bright;
    col[i * 3 + 1] = c[1] * bright;
    col[i * 3 + 2] = c[2] * bright;

    ext[i * 2]     = 0.6 + Math.pow(Math.random(), 3.0) * 3.2; // apparent size
    ext[i * 2 + 1] = 0.25 + Math.random() * 0.85; // depth parallax layer
  }

  geom.positions = pos;
  geom.colors = col;
  geom.extras = ext;

  const pts = new THREE.Points(geom, new THREE.Material());
  pts.userData.fieldRadius = radius;
  return pts;
}

// Build Star System 3D Contents (Stars, Planets, Rings, Moons, Asteroids, Patrol Ships)
export function mulberry32(a){return function(){a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};}
// Irregular rock: lumpy fractal displacement + impact craters + non-uniform base shape
export function rockGeo(seed){
  const r=mulberry32(seed), g=new THREE.SphereGeometry(1,14,10), p=g.positions;
  const ph=[0,1,2,3].map(()=>r()*6.28), sc=[0.72+r()*0.5,0.65+r()*0.5,0.72+r()*0.5];
  const cr=[0,1,2,3,4,5].map(()=>{const v=[r()-.5,r()-.5,r()-.5],l=Math.hypot(...v)||1;return [v[0]/l,v[1]/l,v[2]/l,0.28+r()*0.3,0.3+r()*0.3];});
  let sum=0;
  for(let i=0;i<p.length;i+=3){
    const x=p[i],y=p[i+1],z=p[i+2];
    let d=1+0.16*Math.sin(x*2.1+ph[0])*Math.cos(y*2.7+ph[1])+0.1*Math.sin(z*4.3+x*3.1+ph[2])+0.04*Math.sin(x*9+y*7+z*8+ph[3]);
    for(const c of cr){const a=Math.acos(Math.max(-1,Math.min(1,x*c[0]+y*c[1]+z*c[2])));if(a<c[3]){const q=1-a/c[3];d-=c[4]*0.35*q*q;}}
    p[i]=x*d*sc[0];p[i+1]=y*d*sc[1];p[i+2]=z*d*sc[2];sum+=Math.hypot(p[i],p[i+1],p[i+2]);
  }
  g.meanR=sum/(p.length/3);
  const n=new Float32Array(p.length),ix=g.indices;
  for(let i=0;i<ix.length;i+=3){const a=ix[i]*3,b=ix[i+1]*3,c=ix[i+2]*3;
    const ux=p[b]-p[a],uy=p[b+1]-p[a+1],uz=p[b+2]-p[a+2],vx=p[c]-p[a],vy=p[c+1]-p[a+1],vz=p[c+2]-p[a+2];
    const nx=uy*vz-uz*vy,ny=uz*vx-ux*vz,nz=ux*vy-uy*vx;
    for(const k of [a,b,c]){n[k]+=nx;n[k+1]+=ny;n[k+2]+=nz;}}
  for(let i=0;i<n.length;i+=3){let l=Math.hypot(n[i],n[i+1],n[i+2]);
    if(l<1e-6){n[i]=p[i];n[i+1]=p[i+1];n[i+2]=p[i+2];l=Math.hypot(p[i],p[i+1],p[i+2])||1;}
    else if(n[i]*p[i]+n[i+1]*p[i+1]+n[i+2]*p[i+2]<0){n[i]=-n[i];n[i+1]=-n[i+1];n[i+2]=-n[i+2];}
    n[i]/=l;n[i+1]/=l;n[i+2]/=l;}
  g.normals=n;return g;
}
// Ring tones: Thalassa's rings are ice and silicate dust, never the legacy cyan 0x7dd3fc.
const RING_TONES = { Thalassa: { color: 0xc9c2b4, sec: 0x8e8a82 } };
function ringTone(pl) {
  for (const k in RING_TONES) if (pl.name.startsWith(k)) return RING_TONES[k];
  return { color: pl.rings.color, sec: pl.rings.sec };
}

// ---- THALASSA IV: central planet configuration (1 sim unit = 0.1 km) ----
export const THALASSA = { radiusKm: 6400, gravity: 9.2, atmoKm: 100, denseKm: 25, cloudKm: [5, 18], tempK: 285, rotHours: 31, glideDeg: 9 };
export const BASES = [
  { id: 'nerath', name: 'NERATH PRIME', region: 'Nerath Coast', terrain: 'Coastal industrial', avail: 'CLEARED', desc: 'Deep-water harbor megabase: cargo terminals, offshore platforms, processing towers.', lat: 28, lon: -62, hdg: 90, pad: [44, 64], ground: 0x7c8794, water: 0x0e6b9c, light: 0x7dd3fc, kinds: ['tank', 'tower', 'pipe', 'crane', 'tower'], extra: 'sea' },
  { id: 'valkor', name: 'VALKOR INDUSTRIAL', region: 'Valkor Plateau', terrain: 'Rocky plateau', avail: 'CLEARED', desc: 'Heavy manufacturing: cooling towers, exhaust stacks, conveyors on a dry plateau.', lat: 12, lon: 22, hdg: 200, pad: [70, 90], ground: 0x8a7a68, light: 0xfbbf24, kinds: ['cool', 'stack', 'tower', 'stack', 'tank', 'pipe'], extra: 'peaks' },
  { id: 'erebus', name: 'EREBUS MINING', region: 'Erebus Basin', terrain: 'Volcanic basin', avail: 'LIMITED - HEAVY TRAFFIC', desc: 'Open-pit extraction, ore processing and heavy haul roads in dark mineral terrain.', lat: -18, lon: 72, hdg: 320, pad: [50, 60], ground: 0x3a2a24, light: 0xfb923c, kinds: ['tower', 'tank', 'crane', 'stack', 'pipe'], extra: 'pit' },
  { id: 'azure', name: 'AZURE DEEP PORT', region: 'Azure Expanse', terrain: 'Island archipelago', avail: 'CLEARED', desc: 'Island logistics port with offshore platforms, bridges and elevated cargo pad.', lat: -8, lon: -128, hdg: 45, pad: [46, 56], ground: 0x9ca3af, water: 0x0b7dbf, light: 0x22d3ee, kinds: ['tank', 'crane', 'tower', 'pipe', 'crane'], extra: 'sea' },
  { id: 'kharon', name: 'KHARON FRONTIER', region: 'Kharon Highlands', terrain: 'Alpine highlands', avail: 'CLEARED - HIGH WINDS', desc: 'Remote research and power station on a levelled mountain plateau above deep valleys.', lat: 52, lon: 150, hdg: 270, pad: [48, 58], ground: 0x59626e, light: 0xf87171, kinds: ['tower', 'tower', 'tank', 'pipe'], extra: 'peaks' }
];
// Numbered pads (metres, base frame; world-pads.js): b.pads = [{ id 'AZ-3', number, x, z, deck, radius }], and
// b.atcPad = the pad number the tower assigns by default (Azure Approach: pad 3). b.pad stays the apron size in metres.
for (const b of BASES) { b.atcPad = b.id === 'azure' ? AZURE.atcPad : 1; b.pads = padLayout(b); }
export function baseQuat(n, hdg) { // local +Y -> surface normal, then heading about local up
  const q = new THREE.Quaternion(), al = Math.hypot(n[2], n[0]) || 1;
  q.setFromAxisAngle(new THREE.Vector3(n[2] / al, 0, -n[0] / al), Math.acos(Math.max(-1, Math.min(1, n[1]))));
  q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), hdg * Math.PI / 180)); return q;
}
/**
 * A Thalassa IV base at true scale: the group sits on the sphere at the base's lat/lon (render units,
 * +Y the surface normal, -Z the heading) and holds one metre group, so everything below is authored in metres.
 * g.userData: { base (the BASES record), pads, anim (generic bases, animated by nav.js animBase), update(t, shipLocal)
 * (Azure Deep Port: radar, PAPI and approach strobes; shipLocal is the ship in base-frame metres) }.
 */
export function buildBase(b, R) {
  const g = new THREE.Group(), la = b.lat * Math.PI / 180, lo = b.lon * Math.PI / 180, rnd = mulberry32(b.lat * 131 + b.lon * 7 + 5);
  const n = [Math.cos(la) * Math.sin(lo), Math.sin(la), Math.cos(la) * Math.cos(lo)];
  g.position.set(n[0] * R, n[1] * R, n[2] * R); g.useQuaternion = true; g.quaternion.copy(baseQuat(n, b.hdg));
  const m = metreGroup(); g.add(m);
  const pads = b.pads || padLayout(b);
  g.userData = { base: b, pads, metres: m };
  if (b.id === 'azure') { g.userData.update = buildAzure(m, b, pads, THALASSA.glideDeg); return g; }

  const P = palette(), M = (c, mt, r) => new THREE.Material({ color: c, metalness: mt, roughness: r });
  const acc = M(b.light, 0.3, 0.5), glow = lamp(b.light, 2.2), red = lamp(0xff2a2a, 2.2), gnd = M(b.ground, 0, 1);
  const put = (geo, mat, x, y, z, sx, sy, sz, ry) => part(m, geo, mat, [x, y, z], [sx, sy, sz], ry ? [0, ry, 0] : null);
  const BX = WG.box(), CY = WG.cyl(14), CO = WG.cone(8), COOL = WG.cyl(14);
  put(CY, b.water ? M(b.water, 0.4, 0.25) : gnd, 0, -0.6, 0, 1200, 1.2, 1200);                  // terrain / water patch
  if (b.water) put(CY, gnd, 0, -0.3, 0, 520, 1.2, 520);                                            // island / quay
  const [pw, pl] = b.pad, ext = pads.reduce((a, p) => Math.max(a, Math.abs(p.x) + pw / 2), 0);
  put(BX, P.graphite, 0, 0.25, 0, 2 * ext + 16, 0.5, pl + 16);                                       // reinforced apron
  for (const pad of pads) { // numbered pads: 1 m concrete slab, H, touchdown circle, number, edge lights
    put(BX, P.concrete, pad.x, pad.deck / 2, pad.z, pw, pad.deck, pl);
    part(m, WG.torus(12, 0.35, 4, 40), P.paint, [pad.x, pad.deck + 0.03, pad.z], null, [Math.PI / 2, 0, 0]);
    put(BX, acc, pad.x - 4.5, pad.deck + 0.04, pad.z, 1.4, 0.08, 11); put(BX, acc, pad.x + 4.5, pad.deck + 0.04, pad.z, 1.4, 0.08, 11);
    put(BX, acc, pad.x, pad.deck + 0.04, pad.z, 9, 0.08, 1.4);
    deckText(m, String(pad.number), P.paint, pad.x, pad.deck + 0.05, pad.z + pl / 2 - 9, 8);
    for (let i = 0; i <= 6; i++) for (const sd of [-1, 1]) put(BX, glow, pad.x + sd * pw / 2, pad.deck + 0.3, pad.z - pl / 2 + pl * i / 6, 0.6, 0.4, 0.6);
    for (let i = 1; i < 4; i++) for (const sd of [-1, 1]) put(BX, glow, pad.x - pw / 2 + pw * i / 4, pad.deck + 0.3, pad.z + sd * pl / 2, 0.6, 0.4, 0.6);
  }
  put(CY, P.grey, -ext - 20, 20, -pl / 2, 0.5, 40, 0.5); put(WG.sph(8), red, -ext - 20, 40.8, -pl / 2, 1, 1, 1); // beacon mast
  for (let i = 0; i < 3; i++) put(BX, P.graphite, 0, 0.05, 0, 7, 0.1, 900, i * 2.1 + 0.3);              // access roads
  if (b.extra === 'pit') for (let i = 0; i < 4; i++) put(CY, i % 2 ? P.rust : P.graphite, 260, -0.4 - i * 0.2, 220, 200 - i * 40, 0.6, 200 - i * 40);
  if (b.extra === 'peaks') for (let i = 0; i < 9; i++) { const a = rnd() * 6.28, d = 650 + rnd() * 300, h = 80 + rnd() * 200; put(CO, gnd, Math.cos(a) * d, h / 2, Math.sin(a) * d, 60 + rnd() * 90, h, 60 + rnd() * 90); }
  if (b.extra === 'sea') for (let i = 0; i < 5; i++) { const a = rnd() * 6.28, d = 620 + rnd() * 200; put(CY, gnd, Math.cos(a) * d, 0, Math.sin(a) * d, 14 + rnd() * 22, 1.6, 14 + rnd() * 22); put(BX, P.grey, Math.cos(a) * d, 5, Math.sin(a) * d, 10, 8, 10); }
  const anim = g.userData.anim = { veh: [], rot: [], mats: [red, glow] };
  for (let i = 0; i < 5; i++) { const ry = (i % 3) * 2.1 + 0.3; anim.veh.push({ m: put(BX, i % 2 ? acc : P.grey, 0, 1.2, 0, 3, 1.6, 6.5, ry), ry, sd: i % 2 ? 1 : -1, sp: 0.15 + rnd() * 0.25, ph: rnd() * 6.28, L: 160 + rnd() * 250 }); }
  const cnt = 24 + Math.floor(rnd() * 10);
  for (let i = 0; i < cnt; i++) { // service buildings around the apron (metres), the approach corridor (+z) kept clear
    const a = rnd() * 6.28, d = 90 + rnd() * 320, x = Math.cos(a) * d, z = Math.sin(a) * d, h = 8 + rnd() * 52, r = 3 + rnd() * 9, k = b.kinds[Math.floor(rnd() * b.kinds.length)];
    if ((Math.abs(x) < ext + 40 && Math.abs(z) < pl / 2 + 40) || (Math.abs(x) < ext + 20 && z > 0)) continue;
    if (k === 'tower') { put(BX, rnd() < 0.5 ? P.concrete : P.grey, x, h / 2, z, r * 2, h, r * 2, a); put(BX, P.graphite, x, h + 2, z, r * 1.2, 4, r * 1.2, a); put(CY, P.grey, x, h + 9, z, 0.35, 10, 0.35); if (rnd() < 0.5) anim.rot.push({ m: put(BX, P.grey, x, h + 13, z, 9, 0.6, 1.4), w: 1 + rnd() * 2 }); put(BX, P.windowWarm, x, h * 0.6, z, r * 2.1, 1, r * 2.1, a); }
    else if (k === 'tank') { put(CY, P.tank, x, h * 0.3, z, r * 1.4, h * 0.6, r * 1.4); put(CY, P.grey, x, h * 0.62, z, r * 1.5, 1.2, r * 1.5); }
    else if (k === 'stack') { put(CY, P.graphite, x, h, z, r * 0.55, h * 2, r * 0.55); put(CY, red, x, h * 2 + 0.5, z, r * 0.6, 1, r * 0.6); }
    else if (k === 'cool') put(COOL, P.concrete, x, h * 0.6, z, r * 2, h * 1.2, r * 2);
    else if (k === 'pipe') { const L = 40 + rnd() * 90; put(BX, P.grey, x, 8, z, 2, 2, L, a); put(BX, P.graphite, x, 4, z, 1.2, 8, 1.2, a); }
    else { put(BX, P.rust, x, h * 0.6, z, 2.4, h * 1.2, 2.4); put(BX, P.rust, x + 6, h * 1.2, z, 16, 1.6, 2, a); put(BX, glow, x, h * 1.25, z, 1, 1, 1); }  // crane
  }
  return g;
}
export function buildStarSystemGroup(sysData) {
  const group = new THREE.Group();
  const celestials = [];
  const asteroids = [];
  const traffic = [];
  const K = 2000; // world scale: planet radii ~28k-156k units vs a ~4 unit ship (HUD: 1 unit = 0.1 km)

  // 1. Stars
  for (const st of sysData.stars) {
    const starMat = new THREE.Material({
      type: 'planet',
      planetType: 3,
      color: st.color,
      accentColor: st.accent,
      seed: 1.5
    });
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(st.radius * K, 96, 64), starMat);
    mesh.position.set(st.pos[0] * K, st.pos[1] * K, st.pos[2] * K);
    mesh.userData = { name: st.name, radius: st.radius * K, kind: 'STAR', spin: 10 / (st.radius * K) };
    group.add(mesh);
    celestials.push(mesh);
  }

  // 2. Planets & Rings
  for (const pl of sysData.planets) {
    const pGroup = new THREE.Group();
    pGroup.position.set(pl.pos[0] * K, pl.pos[1] * K, pl.pos[2] * K);
    const PRAD = pl.name.startsWith('Thalassa') ? THALASSA.radiusKm * 10 : pl.radius * K;

    const pMat = new THREE.Material({
      type: 'planet',
      planetType: pl.name.startsWith('Thalassa') ? 4 : pl.type,
      color: pl.color,
      secondaryColor: pl.secondary,
      accentColor: pl.accent,
      seed: pl.seed || 1.0
    });
    const sphere = new THREE.Mesh(new THREE.SphereGeometry(PRAD, 128, 96), pMat);
    pGroup.add(sphere);

    if (pl.rings) {
      const tone = ringTone(pl);
      const rMat = new THREE.Material({
        type: 'ring',
        color: tone.color,
        secondaryColor: tone.sec,
        opacity: 0.82,
        transparent: true,
        seed: pl.seed || 2.0
      });
      const ringMesh = new THREE.Mesh(new THREE.RingGeometry(pl.rings.inner * K, pl.rings.outer * K, 128), rMat);
      ringMesh.rotation.x = pl.rings.tilt || 0.35;
      ringMesh.rotation.z = 0.2;
      pGroup.add(ringMesh);
    }

    if (pl.name.startsWith('Thalassa')) pGroup.add(new THREE.Mesh(new THREE.SphereGeometry(PRAD + THALASSA.atmoKm * 10, 96, 64), new THREE.Material({ type: 'atmosphere', transparent: true, opacity: 1 })));
    pGroup.userData = { name: pl.name, radius: PRAD, kind: 'PLANET', sphere };
    if (pl.name.startsWith('Thalassa')) sphere.userData.bases = BASES.map(bb => { const bg = buildBase(bb, PRAD); sphere.add(bg); return bg; });
    group.add(pGroup);
    celestials.push(pGroup);
  }

  for (const pg of celestials) {
    const pl = sysData.planets.find(p => p.name === pg.userData.name); if (!pl) continue;
    let h = 11; for (const ch of pl.name) h = (h * 31 + ch.charCodeAt(0)) | 0;
    const r = mulberry32(h)(), base = 800 / 6371;
    const ratio = pl.type === 1 ? base * (0.6 + r) : pl.type === 2 ? base * (1.2 + r) : pl.radius >= 34 ? base * (0.25 + r * 0.5) : 0;
    const u = pg.userData, c = new THREE.Color(pl.type === 2 ? pl.color : pl.accent);
    u.spin = (pl.type === 2 ? 1.6 : 1) * (6 + 12 * mulberry32(h ^ 77)()) / u.radius; // equatorial speed ~0.6-3 km/s
    u.atmoH = u.radius * ratio; u.atmoKm = u.atmoH * 0.1; u.sky = [0.15 + 0.8 * c.r, 0.15 + 0.8 * c.g, 0.15 + 0.8 * c.b];
    if (pl.name.startsWith('Thalassa')) { u.atmoH = THALASSA.atmoKm * 10; u.atmoKm = THALASSA.atmoKm; u.spin = 2 * Math.PI / (THALASSA.rotHours * 3600); }
  }

  // 3. Seeded asteroid field: varied shapes, materials (rock / mineral / ice / metal), collision proxies
  let hs = 7; for (const ch of sysData.id) hs = (hs * 31 + ch.charCodeAt(0)) | 0;
  const rnd = mulberry32(hs);
  const rockShapes = [11, 23, 37, 41, 59].map(k => rockGeo(k + hs));
  const rockMats = [
    new THREE.Material({ color: 0x4a4540, secondaryColor: 0x1b1816, metalness: 0.05, roughness: 0.95 }),
    new THREE.Material({ color: 0x7a5c44, secondaryColor: 0x2a1d14, metalness: 0.1, roughness: 0.9 }),
    new THREE.Material({ color: sysData.asteroidColor || 0x64748b, secondaryColor: 0x1e293b, metalness: 0.35, roughness: 0.78 }),
    new THREE.Material({ color: 0xbfe3f2, secondaryColor: 0x5b8aa6, metalness: 0.0, roughness: 0.3 }),
    new THREE.Material({ color: 0x8b8f96, secondaryColor: 0x33363b, metalness: 0.75, roughness: 0.45 })
  ];
  const total = Math.min(150, Math.round((sysData.asteroidCount || 50) * 1.6));
  const bodies = [...sysData.stars, ...sysData.planets].map(o => ({ p: o.pos.map(v => v * K), r: o.radius * K }));
  // true scale: rocks 8-250 m across, drifting at a few m/s, kept 4 km clear of the launch point, of every
  // relay station in this system and of the corridor straight out of their bays along -Z (16 km)
  const keep = [[0, 0, 0], ...Object.values(STATIONS).filter((d) => d.sys === sysData.id).map((d) => d.home)];
  const clear = (x, y, z, r) => bodies.every(o => Math.hypot(x - o.p[0], y - o.p[1], z - o.p[2]) > o.r + r + 25)
    && keep.every(([hx, hy, hz]) => Math.hypot(x - hx, y - hy, z - hz) > r + 40 && !(Math.abs(x - hx) < r + 20 && Math.abs(y - hy) < r + 20 && z < hz + r && z > hz - 160 - r));
  for (let i = 0, tries = 0; i < total && tries < total * 8; tries++) {
    const ang = rnd() * Math.PI * 2, dist = 55 + rnd() * 340;
    const x = Math.cos(ang) * dist, y = (rnd() - 0.5) * 85, z = -120 - Math.sin(ang) * dist;
    const sz = 0.04 + Math.pow(rnd(), 2.2) * 1.2, sc = [sz * (0.8 + rnd() * 0.5), sz * (0.7 + rnd() * 0.5), sz]; // radius 4-125 m
    const geo = rockShapes[Math.floor(rnd() * rockShapes.length)], m = rnd();
    const cr = geo.meanR * (sc[0] + sc[1] + sc[2]) / 3 * 1.05;
    if (!clear(x, y, z, cr)) continue;
    const ast = new THREE.Mesh(geo, rockMats[m < 0.32 ? 0 : m < 0.57 ? 1 : m < 0.76 ? 2 : m < 0.9 ? 3 : 4]);
    ast.position.set(x, y, z); ast.scale.set(sc[0], sc[1], sc[2]);
    ast.rotation.set(rnd() * 3, rnd() * 3, rnd() * 3);
    // rotVel rad/s; driftVel render units/s (0.02 u/s = 2 m/s), x and z only (loop.js integrates them)
    ast.userData = { rotVel: [(rnd() - 0.5) * 0.1, (rnd() - 0.5) * 0.1, (rnd() - 0.5) * 0.1], driftVel: [(rnd() - 0.5) * 0.04, 0, (rnd() - 0.5) * 0.04], cr };
    group.add(ast); asteroids.push(ast); i++;
  }

  // 4. Distant Autonomous Patrol / Trade Spacecraft
  const aiHullMat = new THREE.Material({ color: 0x334155, metalness: 0.8, roughness: 0.3 });
  const aiGlowMat = new THREE.Material({ color: 0x00e5ff, emissive: 0x00e5ff, emissiveIntensity: 2.0 });
  for (let i = 0; i < 4; i++) {
    const aiShip = new THREE.Group();
    const body = new THREE.Mesh(new THREE.ConeGeometry(0.9, 4.2, 6), aiHullMat);
    body.rotation.x = -Math.PI / 2;
    aiShip.add(body);
    const wings = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.15, 1.4), aiHullMat);
    aiShip.add(wings);
    const thruster = new THREE.Mesh(new THREE.SphereGeometry(0.45, 8, 8), aiGlowMat);
    thruster.position.set(0, 0, 2.2);
    aiShip.add(thruster);

    aiShip.scale.set(0.08, 0.08, 0.08); // modelled ~4 units long; drawn as a 34 m patrol craft
    // loop.js flies them on circles (orbitRadius, yBase in render units) around (0, yBase, -220): 4-8 km circuits
    // 22 km out, so they never cross the departure lane next to the launch point
    aiShip.userData = {
      speed: 14 + Math.random() * 18,
      orbitAngle: Math.random() * Math.PI * 2,
      orbitRadius: 40 + Math.random() * 40,
      yBase: (Math.random() - 0.5) * 40
    };
    aiShip.position.set(Math.cos(aiShip.userData.orbitAngle) * aiShip.userData.orbitRadius, aiShip.userData.yBase, -220 + Math.sin(aiShip.userData.orbitAngle) * aiShip.userData.orbitRadius);
    group.add(aiShip);
    traffic.push(aiShip);
  }

  group.userData = { celestials, asteroids, traffic };
  buildStations(sysData.id, group); // relay stations (true scale), group.userData.stations
  return group;
}
