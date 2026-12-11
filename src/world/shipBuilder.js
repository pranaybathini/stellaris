// Procedural spacecraft builder, ported from the original STELLARIS simulator.
// The part layout below is the original buildSpacecraftMesh almost line for line; what changed is
// what happens afterwards: parts that share a material are baked into one geometry, so a ship
// costs about 6 draw calls instead of ~50.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MATERIAL_FINISHES } from '../data/ships.js';
import { createHullMaterial, createPlumeMaterial } from './materials.js';

// The original engine composed rotations in YXZ order; keep that so every part lands where it did.
function part(geometry, matKey) {
  const m = new THREE.Mesh(geometry, null);
  m.rotation.order = 'YXZ';
  m.userData.matKey = matKey;
  return m;
}

/** Build the raw part hierarchy (one mesh per part) for a ship config. */
function buildParts(cfg) {
  const root = new THREE.Group();
  const primaryMat = 'primary', secondaryMat = 'secondary', accentEmissiveMat = 'accent';
  const canopyMat = 'canopy', engineGlowMat = 'engineGlow', plumeMat = 'plume';
  const cls = cfg.shipClass;

  // 1. CLASS-SPECIFIC FUSELAGE & SILHOUETTE
  if (cls === 'WRAITH') {
    // Sleek needle interceptor fuselage
    const nose = part(new THREE.ConeGeometry(0.65, 3.6, 8), primaryMat);
    nose.rotation.x = -Math.PI / 2;
    nose.position.set(0, 0, -2.4);
    root.add(nose);

    const core = part(new THREE.CylinderGeometry(0.65, 0.85, 3.2, 8), primaryMat);
    core.rotation.x = Math.PI / 2;
    core.position.set(0, 0, 1.0);
    root.add(core);

    const intakesL = part(new THREE.BoxGeometry(0.55, 0.42, 2.6), secondaryMat);
    intakesL.position.set(-0.78, -0.05, 0.8);
    root.add(intakesL);
    const intakesR = part(new THREE.BoxGeometry(0.55, 0.42, 2.6), secondaryMat);
    intakesR.position.set(0.78, -0.05, 0.8);
    root.add(intakesR);

    const canopy = part(new THREE.SphereGeometry(0.46, 16, 12), canopyMat);
    canopy.scale.set(0.85, 0.58, 2.4);
    canopy.position.set(0, 0.34, -0.7);
    root.add(canopy);
  } else if (cls === 'PHANTOM') {
    // Faceted diamond stealth hull
    const nose = part(new THREE.ConeGeometry(1.05, 3.4, 4), primaryMat);
    nose.rotation.x = -Math.PI / 2;
    nose.rotation.z = Math.PI / 4;
    nose.scale.set(1.25, 0.45, 1.0);
    nose.position.set(0, 0, -2.1);
    root.add(nose);

    const body = part(new THREE.BoxGeometry(2.1, 0.55, 3.6), primaryMat);
    body.position.set(0, 0, 1.0);
    root.add(body);

    const dorsalDeck = part(new THREE.BoxGeometry(1.2, 0.35, 3.0), secondaryMat);
    dorsalDeck.position.set(0, 0.32, 0.9);
    root.add(dorsalDeck);

    const canopy = part(new THREE.ConeGeometry(0.58, 2.2, 4), canopyMat);
    canopy.rotation.x = -Math.PI / 2;
    canopy.scale.set(0.9, 0.55, 1.0);
    canopy.position.set(0, 0.42, -0.6);
    root.add(canopy);
  } else if (cls === 'TITAN') {
    // Heavy multi-deck armored corvette
    const bow = part(new THREE.BoxGeometry(2.2, 0.85, 2.8), primaryMat);
    bow.position.set(0, 0, -1.8);
    root.add(bow);

    const prow = part(new THREE.CylinderGeometry(0.6, 1.1, 1.8, 6), secondaryMat);
    prow.rotation.x = -Math.PI / 2;
    prow.scale.set(1.3, 0.65, 1.0);
    prow.position.set(0, -0.05, -3.6);
    root.add(prow);

    const mainHull = part(new THREE.BoxGeometry(2.8, 1.05, 4.0), primaryMat);
    mainHull.position.set(0, 0.05, 1.1);
    root.add(mainHull);

    const bridgeTower = part(new THREE.BoxGeometry(1.3, 0.6, 2.1), secondaryMat);
    bridgeTower.position.set(0, 0.72, 0.8);
    root.add(bridgeTower);

    const bridgeVisor = part(new THREE.BoxGeometry(1.18, 0.25, 0.9), canopyMat);
    bridgeVisor.position.set(0, 0.80, -0.05);
    root.add(bridgeVisor);
  } else if (cls === 'SPECTRE') {
    // Experimental needle prototype with forward rail prongs
    const railL = part(new THREE.BoxGeometry(0.22, 0.26, 4.8), primaryMat);
    railL.position.set(-0.32, 0, -2.2);
    root.add(railL);
    const railR = part(new THREE.BoxGeometry(0.22, 0.26, 4.8), primaryMat);
    railR.position.set(0.32, 0, -2.2);
    root.add(railR);

    const energyCore = part(new THREE.CylinderGeometry(0.14, 0.14, 3.8, 12), accentEmissiveMat);
    energyCore.rotation.x = Math.PI / 2;
    energyCore.position.set(0, 0, -1.8);
    root.add(energyCore);

    const fuselage = part(new THREE.CylinderGeometry(0.62, 0.88, 3.8, 12), primaryMat);
    fuselage.rotation.x = Math.PI / 2;
    fuselage.scale.set(1.1, 0.72, 1.0);
    fuselage.position.set(0, 0, 1.1);
    root.add(fuselage);

    const canopy = part(new THREE.SphereGeometry(0.45, 16, 12), canopyMat);
    canopy.scale.set(0.8, 0.55, 2.2);
    canopy.position.set(0, 0.38, 0.4);
    root.add(canopy);
  } else if (cls === 'VOYAGER') {
    // Scientific survey vessel with saucer-blended neck & sensor pod
    const saucer = part(new THREE.CylinderGeometry(1.65, 1.85, 0.36, 24), primaryMat);
    saucer.scale.set(1.0, 1.0, 1.25);
    saucer.position.set(0, 0.12, -1.5);
    root.add(saucer);

    const dome = part(new THREE.SphereGeometry(0.68, 18, 12), canopyMat);
    dome.scale.set(1.0, 0.45, 1.35);
    dome.position.set(0, 0.28, -1.4);
    root.add(dome);

    const engineeringHull = part(new THREE.CylinderGeometry(0.68, 0.82, 3.6, 16), secondaryMat);
    engineeringHull.rotation.x = Math.PI / 2;
    engineeringHull.position.set(0, -0.12, 1.2);
    root.add(engineeringHull);
  } else {
    // NOVA (Default Balanced Explorer)
    const nose = part(new THREE.ConeGeometry(0.82, 3.0, 12), primaryMat);
    nose.rotation.x = -Math.PI / 2;
    nose.scale.set(1.15, 0.65, 1.0);
    nose.position.set(0, 0, -2.2);
    root.add(nose);

    const hull = part(new THREE.CylinderGeometry(0.82, 1.05, 3.6, 12), primaryMat);
    hull.rotation.x = Math.PI / 2;
    hull.scale.set(1.2, 0.68, 1.0);
    hull.position.set(0, 0, 1.0);
    root.add(hull);

    const canopy = part(new THREE.SphereGeometry(0.54, 18, 14), canopyMat);
    canopy.scale.set(0.88, 0.58, 2.2);
    canopy.position.set(0, 0.38, -0.55);
    root.add(canopy);
  }

  // 2. MODULAR WING ARCHITECTURE
  let wingSpan = 3.2;
  if (cfg.wingStyle === 'swept') {
    wingSpan = 3.4;
    for (const dir of [-1, 1]) {
      const w = part(new THREE.BoxGeometry(2.6, 0.14, 1.6), primaryMat);
      w.position.set(dir * 1.75, -0.04, 1.15);
      w.rotation.y = dir * -0.32;
      root.add(w);
      const trim = part(new THREE.BoxGeometry(2.5, 0.08, 0.32), secondaryMat);
      trim.position.set(dir * 1.75, -0.03, 0.42);
      trim.rotation.y = dir * -0.32;
      root.add(trim);
    }
  } else if (cfg.wingStyle === 'forward') {
    wingSpan = 3.3;
    for (const dir of [-1, 1]) {
      const w = part(new THREE.BoxGeometry(2.5, 0.14, 1.4), primaryMat);
      w.position.set(dir * 1.7, -0.02, 0.75);
      w.rotation.y = dir * 0.38;
      root.add(w);
      const canard = part(new THREE.BoxGeometry(1.1, 0.09, 0.55), secondaryMat);
      canard.position.set(dir * 0.85, 0.04, -1.35);
      canard.rotation.y = dir * -0.25;
      root.add(canard);
    }
  } else if (cfg.wingStyle === 'delta') {
    wingSpan = 3.6;
    for (const dir of [-1, 1]) {
      const w = part(new THREE.BoxGeometry(2.8, 0.18, 2.7), primaryMat);
      w.position.set(dir * 1.8, -0.06, 1.1);
      w.rotation.y = dir * -0.45;
      root.add(w);
    }
  } else if (cfg.wingStyle === 'high_aspect') {
    wingSpan = 4.5;
    for (const dir of [-1, 1]) {
      const w = part(new THREE.BoxGeometry(3.8, 0.11, 0.95), primaryMat);
      w.position.set(dir * 2.35, 0.02, 0.85);
      w.rotation.y = dir * -0.10;
      root.add(w);
      const solarStrip = part(new THREE.BoxGeometry(3.5, 0.13, 0.22), accentEmissiveMat);
      solarStrip.position.set(dir * 2.35, 0.02, 0.85);
      solarStrip.rotation.y = dir * -0.10;
      root.add(solarStrip);
    }
  } else if (cfg.wingStyle === 'stealth_angular') {
    wingSpan = 3.5;
    for (const dir of [-1, 1]) {
      const w = part(new THREE.BoxGeometry(2.6, 0.15, 1.85), primaryMat);
      w.position.set(dir * 1.75, -0.02, 0.95);
      w.rotation.y = dir * -0.28;
      w.rotation.z = dir * -0.08;
      root.add(w);
    }
  }

  // 3. MODULAR WINGTIP TERMINATIONS
  for (const dir of [-1, 1]) {
    const tipX = dir * (wingSpan - 0.25);
    if (cfg.wingtipStyle === 'winglets') {
      const wl = part(new THREE.BoxGeometry(0.12, 0.85, 0.95), secondaryMat);
      wl.position.set(tipX, 0.34, 1.25);
      wl.rotation.z = dir * -0.22;
      root.add(wl);
    } else if (cfg.wingtipStyle === 'laser_pods') {
      const pod = part(new THREE.CylinderGeometry(0.14, 0.18, 1.8, 10), secondaryMat);
      pod.rotation.x = Math.PI / 2;
      pod.position.set(tipX, -0.04, 0.95);
      root.add(pod);
      const emitter = part(new THREE.SphereGeometry(0.12, 8, 8), accentEmissiveMat);
      emitter.position.set(tipX, -0.04, 0.02);
      root.add(emitter);
    } else if (cfg.wingtipStyle === 'vortex_fins') {
      const vfTop = part(new THREE.BoxGeometry(0.10, 0.65, 0.8), secondaryMat);
      vfTop.position.set(tipX, 0.25, 1.3);
      vfTop.rotation.z = dir * -0.45;
      root.add(vfTop);
      const vfBot = part(new THREE.BoxGeometry(0.10, 0.55, 0.8), secondaryMat);
      vfBot.position.set(tipX, -0.25, 1.3);
      vfBot.rotation.z = dir * 0.45;
      root.add(vfBot);
    }
    // Navigation running lights at wingtips
    const navLight = part(new THREE.SphereGeometry(0.08, 8, 8), accentEmissiveMat);
    navLight.position.set(tipX, 0.02, 1.15);
    root.add(navLight);
  }

  // 4. MODULAR FUSELAGE DETAILING
  if (cfg.hullDetail === 'ribbed') {
    for (let z = -0.6; z <= 2.0; z += 0.65) {
      const rib = part(new THREE.BoxGeometry(1.45, 0.14, 0.18), secondaryMat);
      rib.position.set(0, 0.36, z);
      root.add(rib);
    }
  } else if (cfg.hullDetail === 'dorsal_spine') {
    const spine = part(new THREE.BoxGeometry(0.28, 0.32, 3.6), secondaryMat);
    spine.position.set(0, 0.44, 0.6);
    root.add(spine);
    const conduit = part(new THREE.BoxGeometry(0.12, 0.36, 3.4), accentEmissiveMat);
    conduit.position.set(0, 0.46, 0.6);
    root.add(conduit);
  } else if (cfg.hullDetail === 'stealth_chines') {
    for (const dir of [-1, 1]) {
      const chine = part(new THREE.BoxGeometry(0.45, 0.08, 3.8), secondaryMat);
      chine.position.set(dir * 0.92, 0.08, 0.3);
      chine.rotation.z = dir * 0.25;
      root.add(chine);
    }
  }

  // 5. MODULAR STABILIZER FINS
  if (cfg.finStyle === 'twin_canted') {
    for (const dir of [-1, 1]) {
      const fin = part(new THREE.BoxGeometry(0.12, 1.15, 1.25), secondaryMat);
      fin.position.set(dir * 0.85, 0.62, 2.05);
      fin.rotation.z = dir * -0.32;
      root.add(fin);
    }
  } else if (cfg.finStyle === 'single_dorsal') {
    const fin = part(new THREE.BoxGeometry(0.14, 1.45, 1.5), secondaryMat);
    fin.position.set(0, 0.82, 2.0);
    root.add(fin);
  } else if (cfg.finStyle === 'x_fins') {
    for (const dx of [-1, 1]) {
      for (const dy of [-1, 1]) {
        const fin = part(new THREE.BoxGeometry(0.11, 0.95, 1.1), secondaryMat);
        fin.position.set(dx * 0.95, dy * 0.48, 2.05);
        fin.rotation.z = dx * dy * -0.55;
        root.add(fin);
      }
    }
  }

  // 6. MODULAR EXTERNAL EQUIPMENT
  if (cfg.equipStyle === 'sensor_array') {
    const mast = part(new THREE.CylinderGeometry(0.08, 0.12, 0.55, 8), secondaryMat);
    mast.position.set(0, 0.65, 1.35);
    root.add(mast);
    const dish = part(new THREE.CylinderGeometry(0.68, 0.52, 0.14, 18), primaryMat);
    dish.position.set(0, 0.92, 1.35);
    root.add(dish);
    const dishCore = part(new THREE.SphereGeometry(0.16, 10, 10), accentEmissiveMat);
    dishCore.position.set(0, 1.0, 1.35);
    root.add(dishCore);
  } else if (cfg.equipStyle === 'drop_tanks') {
    for (const dir of [-1, 1]) {
      const tank = part(new THREE.CylinderGeometry(0.26, 0.26, 2.4, 12), secondaryMat);
      tank.rotation.x = Math.PI / 2;
      tank.position.set(dir * 1.35, -0.28, 1.05);
      root.add(tank);
    }
  } else if (cfg.equipStyle === 'shield_pylons') {
    for (const dir of [-1, 1]) {
      const pylon = part(new THREE.BoxGeometry(0.24, 0.36, 1.8), secondaryMat);
      pylon.position.set(dir * 1.15, 0.28, 1.1);
      root.add(pylon);
      const strip = part(new THREE.BoxGeometry(0.26, 0.10, 1.65), accentEmissiveMat);
      strip.position.set(dir * 1.15, 0.38, 1.1);
      root.add(strip);
    }
  }

  // 7. MODULAR PROPULSION ENGINES & EXHAUST PLUMES
  const plumes = [];
  const addNozzle = (x, y, z, radius, len) => {
    const housing = part(new THREE.CylinderGeometry(radius * 1.15, radius * 0.92, 0.75, 16), secondaryMat);
    housing.rotation.x = Math.PI / 2;
    housing.position.set(x, y, z);
    root.add(housing);

    const core = part(new THREE.CylinderGeometry(radius * 0.78, radius * 0.78, 0.2, 16), engineGlowMat);
    core.rotation.x = Math.PI / 2;
    core.position.set(x, y, z + 0.32);
    root.add(core);

    const plumeLen = cfg.exhaustType === 'ion' ? len * 1.45 : len;
    const plumeRad = cfg.exhaustType === 'ion' ? radius * 0.58 : radius * 0.82;
    const plume = part(new THREE.ConeGeometry(plumeRad, plumeLen, 14), plumeMat);
    plume.rotation.x = Math.PI / 2;
    plume.position.set(x, y, z + 0.38 + plumeLen * 0.5);
    plume.userData.baseZ = z + 0.38;
    plume.userData.baseLen = plumeLen;
    root.add(plume);
    plumes.push(plume);
  };

  if (cfg.engineType === 'single_core') {
    addNozzle(0, 0, 2.85, 0.62, 2.4);
  } else if (cfg.engineType === 'twin') {
    addNozzle(-0.56, 0, 2.85, 0.42, 2.1);
    addNozzle( 0.56, 0, 2.85, 0.42, 2.1);
  } else if (cfg.engineType === 'quad_heavy') {
    addNozzle(-0.85,  0.22, 2.85, 0.34, 1.9);
    addNozzle( 0.85,  0.22, 2.85, 0.34, 1.9);
    addNozzle(-0.48, -0.22, 2.85, 0.34, 1.9);
    addNozzle( 0.48, -0.22, 2.85, 0.34, 1.9);
  } else if (cfg.engineType === 'ring_drive') {
    const ring = part(new THREE.TorusGeometry(1.25, 0.14, 12, 32), secondaryMat);
    ring.position.set(0, 0.05, 2.55);
    root.add(ring);
    const innerGlowRing = part(new THREE.TorusGeometry(1.12, 0.06, 10, 32), engineGlowMat);
    innerGlowRing.position.set(0, 0.05, 2.58);
    root.add(innerGlowRing);
    addNozzle(0, 0, 2.85, 0.50, 2.6);
  }


  return { root, plumes };
}

// Geometry is cached per part signature so a fleet of identical enemies shares buffers.
const bakedCache = new Map();

function geometryKey(cfg) {
  return [cfg.shipClass, cfg.wingStyle, cfg.wingtipStyle, cfg.hullDetail, cfg.finStyle, cfg.equipStyle, cfg.engineType, cfg.exhaustType].join('|');
}

/** Merge parts by material. Plumes stay separate so they can stretch with thrust. */
function bake(cfg) {
  const key = geometryKey(cfg);
  if (bakedCache.has(key)) return bakedCache.get(key);
  const { root, plumes } = buildParts(cfg);
  root.updateMatrixWorld(true);
  const groups = {};
  const plumeInfo = [];
  for (const m of root.children) {
    const g = m.geometry.clone();
    g.applyMatrix4(m.matrixWorld);
    // Keep only the attributes every part has so they merge cleanly.
    for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name);
    if (m.userData.matKey === 'plume') {
      // A plume is stored un-transformed along z, so it can be scaled from its nozzle.
      const pg = m.geometry.clone();
      pg.rotateX(Math.PI / 2);
      pg.translate(0, 0, 0.5 * m.userData.baseLen);
      plumeInfo.push({ geometry: pg, x: m.position.x, y: m.position.y, z: m.userData.baseZ });
      continue;
    }
    (groups[m.userData.matKey] ||= []).push(g.index ? g : g);
  }
  const merged = {};
  for (const [k, list] of Object.entries(groups)) {
    const indexed = list.map((g) => (g.index ? g : g));
    merged[k] = mergeGeometries(indexed, false);
    merged[k].computeBoundingSphere();
  }
  // All plumes of a ship in one geometry for the cheap (enemy) path.
  const plumeMerged = plumeInfo.length ? mergeGeometries(plumeInfo.map((p) => p.geometry.clone().translate(p.x, p.y, p.z)), false) : null;
  let radius = 0;
  for (const g of Object.values(merged)) radius = Math.max(radius, g.boundingSphere.center.length() + g.boundingSphere.radius);
  const out = { merged, plumeInfo, plumeMerged, radius, plumeCount: plumes.length };
  bakedCache.set(key, out);
  return out;
}

const materialCache = new Map();

function materialsFor(cfg) {
  const key = [cfg.primaryColor, cfg.secondaryColor, cfg.accentColor, cfg.engineColor, cfg.canopyColor, cfg.materialFinish, cfg.decalPattern].join('|');
  if (materialCache.has(key)) return materialCache.get(key);
  const finish = MATERIAL_FINISHES[cfg.materialFinish] || MATERIAL_FINISHES.titanium;
  const mats = {
    primary: createHullMaterial({ color: cfg.primaryColor, accent: cfg.accentColor, secondary: cfg.secondaryColor, metalness: finish.metalness, roughness: finish.roughness, decal: Number(cfg.decalPattern) || 0 }),
    secondary: createHullMaterial({ color: cfg.secondaryColor, accent: cfg.accentColor, secondary: cfg.primaryColor, metalness: Math.min(0.95, finish.metalness + 0.1), roughness: Math.max(0.1, finish.roughness - 0.08), decal: 0 }),
    accent: new THREE.MeshStandardMaterial({ color: cfg.accentColor, emissive: cfg.accentColor, emissiveIntensity: 2.2, metalness: 0.5, roughness: 0.2 }),
    canopy: new THREE.MeshStandardMaterial({ color: cfg.canopyColor, emissive: cfg.canopyColor, emissiveIntensity: 0.35, metalness: 0.95, roughness: 0.06, transparent: true, opacity: 0.85 }),
    engineGlow: new THREE.MeshStandardMaterial({ color: cfg.engineColor, emissive: cfg.engineColor, emissiveIntensity: 3, metalness: 0.2, roughness: 0.1 }),
    plume: createPlumeMaterial(cfg.engineColor, cfg.exhaustType)
  };
  materialCache.set(key, mats);
  return mats;
}

/**
 * Build a ship as a THREE.Group with one mesh per material.
 * `individualPlumes` gives each nozzle its own mesh (player ship); otherwise all plumes share one mesh.
 */
export function buildShip(cfg, { individualPlumes = true } = {}) {
  const baked = bake(cfg);
  const mats = materialsFor(cfg);
  const group = new THREE.Group();
  for (const [k, geo] of Object.entries(baked.merged)) {
    const mesh = new THREE.Mesh(geo, mats[k]);
    mesh.renderOrder = k === 'canopy' ? 2 : 0;
    group.add(mesh);
  }
  const plumes = [];
  if (individualPlumes) {
    for (const p of baked.plumeInfo) {
      const mesh = new THREE.Mesh(p.geometry, mats.plume);
      mesh.position.set(p.x, p.y, p.z);
      mesh.renderOrder = 3;
      group.add(mesh);
      plumes.push(mesh);
    }
  } else if (baked.plumeMerged) {
    const mesh = new THREE.Mesh(baked.plumeMerged, mats.plume);
    mesh.renderOrder = 3;
    group.add(mesh);
    plumes.push(mesh);
  }
  group.userData = { plumes, materials: mats, radius: baked.radius };
  return group;
}

/** Hardpoint positions (ship space) where bolts leave the ship, from the wing layout. */
export function gunMounts(cfg, guns) {
  const span = { swept: 3.4, forward: 3.3, delta: 3.6, high_aspect: 4.5, stealth_angular: 3.5 }[cfg.wingStyle] || 3.2;
  if (guns === 4) return [[-(span - 0.25), -0.04, -0.2], [span - 0.25, -0.04, -0.2], [-1.0, -0.1, -1.6], [1.0, -0.1, -1.6]];
  return [[-1.1, -0.08, -1.2], [1.1, -0.08, -1.2]];
}

export function disposeShipCaches() {
  for (const b of bakedCache.values()) { Object.values(b.merged).forEach((g) => g.dispose()); }
  bakedCache.clear();
}
