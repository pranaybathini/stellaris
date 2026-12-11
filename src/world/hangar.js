// The hangar bay from the original simulator: reflective grid deck, landing pad rings, gantries,
// warning beacons, blast doors and light shafts. Static parts are merged per material.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

function floorMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(0x07101f) }, uAccent: { value: new THREE.Color(0x00e5ff) }, uTime: { value: 0 }, uLights: { value: 1 } },
    vertexShader: /* glsl */`
      varying vec3 vW;
      void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: /* glsl */`
      uniform vec3 uColor, uAccent; uniform float uTime, uLights; varying vec3 vW;
      void main() {
        vec2 grid = abs(fract(vW.xz * 0.25 - 0.5) - 0.5) / fwidth(vW.xz * 0.25);
        float line = 1.0 - min(min(grid.x, grid.y), 1.0);
        float dist = length(vW.xz);
        float ring1 = smoothstep(0.18, 0.0, abs(dist - 8.2));
        float ring2 = smoothstep(0.12, 0.0, abs(dist - 11.5));
        float sweep = smoothstep(0.6, 0.0, abs(dist - mod(uTime * 6.0, 40.0))) * 0.35;
        float fade = exp(-dist * 0.045);
        vec3 col = uColor * (0.6 + 0.4 * fade) + uAccent * (line * 0.22 + ring1 * 0.9 + ring2 * 0.5 + sweep * line * 3.0) * fade * uLights;
        // fake glossy reflection of the light shafts above
        float shaft = 0.0;
        for (int i = -1; i <= 1; i++) shaft += exp(-pow(length(vW.xz - vec2(float(i) * 7.5, 0.0)) * 0.35, 2.0));
        col += uAccent * shaft * 0.08 * uLights;
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
}

export function buildHangar() {
  const group = new THREE.Group();
  const floorMat = floorMaterial();
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(120, 120), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -1.85;
  group.add(floor);

  const parts = { beam: [], pad: [], warn: [], glow: [] };
  const add = (key, geo, x, y, z, rx = 0) => {
    const m = new THREE.Matrix4().makeRotationX(rx).setPosition(x, y, z);
    parts[key].push(geo.applyMatrix4(m));
  };
  add('pad', new THREE.TorusGeometry(6.8, 0.22, 10, 64), 0, -1.78, 0, Math.PI / 2);
  add('glow', new THREE.TorusGeometry(6.4, 0.06, 8, 64), 0, -1.72, 0, Math.PI / 2);
  for (let z = -22; z <= 22; z += 11) {
    for (const dir of [-1, 1]) {
      add('beam', new THREE.BoxGeometry(1.6, 18, 1.6), dir * 18, 7, z);
      add('warn', new THREE.BoxGeometry(0.25, 1.4, 0.25), dir * 17.1, 1.5, z);
    }
    add('beam', new THREE.BoxGeometry(38, 1.2, 1.4), 0, 15.5, z);
  }
  add('beam', new THREE.BoxGeometry(44, 22, 1.5), 0, 8, -34);
  add('glow', new THREE.BoxGeometry(24, 0.45, 1.7), 0, 4.5, -33.8);

  const mats = {
    beam: new THREE.MeshStandardMaterial({ color: 0x0d1b30, metalness: 0.75, roughness: 0.35 }),
    pad: new THREE.MeshStandardMaterial({ color: 0x0f1f38, metalness: 0.8, roughness: 0.25 }),
    warn: new THREE.MeshStandardMaterial({ color: 0xffab00, emissive: 0xffab00, emissiveIntensity: 1.2 }),
    glow: new THREE.MeshStandardMaterial({ color: 0x00e5ff, emissive: 0x00e5ff, emissiveIntensity: 1.4 })
  };
  for (const [k, list] of Object.entries(parts)) {
    const geo = mergeGeometries(list.map((g) => { for (const n of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(n)) g.deleteAttribute(n); return g; }));
    group.add(new THREE.Mesh(geo, mats[k]));
  }

  // Soft volumetric light shafts (one merged additive mesh).
  const shafts = [];
  for (const x of [-7.5, 0, 7.5]) shafts.push(new THREE.CylinderGeometry(1.2, 5.2, 16, 24, 1, true).translate(x, 6.2, 0));
  const shaftMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: { uColor: { value: new THREE.Color(0x00d8ff) }, uLights: { value: 1 } },
    vertexShader: /* glsl */`
      varying float vY; varying float vF;
      void main() {
        vY = position.y;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vF = abs(dot(normalize(normalMatrix * normal), normalize(-mv.xyz)));
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 uColor; uniform float uLights; varying float vY; varying float vF;
      void main() { float a = smoothstep(-1.8, 8.0, vY) * smoothstep(14.2, 9.0, vY) * vF * 0.11 * uLights; gl_FragColor = vec4(uColor * a, 1.0); }`
  });
  group.add(new THREE.Mesh(mergeGeometries(shafts), shaftMat));

  const key = new THREE.PointLight(0x7fe9ff, 60, 40, 1.6);
  key.position.set(0, 9, 4);
  const rim = new THREE.PointLight(0xffab00, 25, 40, 1.8);
  rim.position.set(-10, 3, -12);
  group.add(key, rim, new THREE.HemisphereLight(0x2a4d7a, 0x050a14, 0.9));

  group.userData = {
    update(t, lightsOn) {
      floorMat.uniforms.uTime.value = t;
      const l = lightsOn ? 1 : 0.15;
      floorMat.uniforms.uLights.value = l;
      shaftMat.uniforms.uLights.value = l;
      mats.warn.emissiveIntensity = 0.6 + 0.8 * (Math.sin(t * 4) > 0 ? 1 : 0.2);
      key.intensity = 60 * l;
    }
  };
  return group;
}
