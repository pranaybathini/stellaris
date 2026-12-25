// GLSL: mesh shader source (GGX hull, procedural planets and stars, rings, hyperspace corridor, legacy floor, atmosphere).
// One source, specialised per mode by meshProgramSource(): uShaderMode (and uPlanetType for Thalassa) become
// constants, so each material pays only for its own branch. Output is linear radiance; common.js tone-maps it.
// Colour literals authored in sRGB are wrapped in SRGB(). FBM_OCTAVES and SCATTER_STEPS are quality defines.

export const meshVS = `
        attribute vec3 aPosition;
        attribute vec3 aNormal;
        attribute vec2 aUv;
        uniform mat4 uModelWorld;
        uniform mat4 uView;
        uniform mat4 uProj;
        varying vec3 vWorldPos;
        varying vec3 vLocalPos;
        varying vec3 vNormal;
        varying vec2 vUv;
        varying vec3 vLocalNormal;
        varying vec4 vModel;   // model origin in world space, model scale
        void main() {
          vLocalPos = aPosition;
          vLocalNormal = aNormal;
          vModel = vec4(uModelWorld[3].xyz, length(uModelWorld[0].xyz));
          vec4 wp = uModelWorld * vec4(aPosition, 1.0);
          vWorldPos = wp.xyz;
          vNormal = normalize(mat3(uModelWorld[0].xyz, uModelWorld[1].xyz, uModelWorld[2].xyz) * aNormal);
          vUv = aUv;
          gl_Position = uProj * uView * wp;
        }
      `;

export const meshFS = `
        varying vec3 vWorldPos;
        varying vec3 vLocalPos;
        varying vec3 vNormal;
        varying vec2 vUv;
        varying vec3 vLocalNormal;
        varying vec4 vModel;

        uniform vec3 uCameraPos;
        // Lighting record (engine/light.js createLighting, set by game/lighting.js through renderer.setLighting)
        uniform vec4 uSunPos;          // xyz: star position (w 1) or direction to a directional key (w 0)
        uniform float uSunRadius;      // star radius in world units (eclipse penumbra)
        uniform vec3 uAmbient;         // flat ambient irradiance (0.012 x key, cool)
        uniform vec3 uEnvAxis;
        uniform vec3 uEnvUp;
        uniform vec3 uEnvHorizon;
        uniform vec3 uEnvDown;
        uniform vec3 uFillDir;         // planet-shine: direction to the planet and its colour
        uniform vec3 uFillColor;
        uniform vec4 uOccluder;        // eclipse sphere: centre, radius (0 = none)
        uniform int uPointCount;
        uniform vec4 uPointPos[MAX_POINTS];   // xyz, range
        uniform vec3 uPointCol[MAX_POINTS];
        uniform vec4 uPointDir[MAX_POINTS];   // spot axis, cos outer angle (< -1.5: omni)
        uniform float uPointSoft[MAX_POINTS]; // falloff softening added to d^2 (0.25 for a lamp; more for a merged fill)
        uniform vec3 uBandAxis;
        uniform vec3 uBandOrigin;
        uniform vec3 uBandColor;
        uniform vec4 uAtmoTint;        // per planet: atmosphere colour, strength (0 = airless)
        uniform float uPanelSize;      // per material: panel cell in local units (0 = no seams)
        uniform vec3 uSunColor;

        uniform int uShaderMode; // 0 = PBR Hull, 1 = Procedural Planet, 2 = Planetary Ring, 3 = Hyperspace Tunnel, 4 = Hangar Floor
        uniform vec3 uColor;
        uniform vec3 uSecondaryColor;
        uniform vec3 uAccentColor;
        uniform vec3 uEmissive;
        uniform float uEmissiveIntensity;
        uniform float uMetalness;
        uniform float uRoughness;
        uniform float uOpacity;
        uniform int uDecalPattern;
        uniform int uPlanetType;
        uniform float uSeed;
        uniform float uTime;
        uniform float uAtmoK;
        uniform float uAtmoDens;
        uniform vec3 uAtmoCol;
        uniform float uHyperIntensity;

        float hash(vec3 p) {
          p = fract(p * 0.3183099 + .1);
          p *= 17.0;
          return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
        }

        float noise(vec3 x) {
          vec3 i = floor(x);
          vec3 f = fract(x);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(mix(hash(i + vec3(0,0,0)), hash(i + vec3(1,0,0)), f.x),
                         mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
                     mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x),
                         mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
        }

        float fbm(vec3 p) {
          float v = 0.0;
          float a = 0.5;
          for (int i = 0; i < FBM_OCTAVES; i++) {
            v += a * noise(p);
            p *= 2.05;
            a *= 0.5;
          }
          return v;
        }

        uniform vec3 uBases[5];
        uniform vec3 uTC;
        uniform vec3 uTP;
        uniform vec2 uTRot;
        const vec3 TAU0 = vec3(0.10, 0.23, 0.55);

        // ---- Atmosphere: single-scattering Rayleigh integral along a ray (planet centre uTC, radius uTP.x, thickness uTP.y, scale height uTP.z) ----
        void atmoScatter(vec3 ro, vec3 rd, float tmax, vec3 sunDir, out vec3 sum, out vec3 Tr) {
          float R = uTP.x, Rs = uTP.x + uTP.y, Hs = max(uTP.z, 1e-3);
          sum = vec3(0.0); Tr = vec3(1.0);
          float b = dot(ro, rd), c = dot(ro, ro) - Rs * Rs, disc = b * b - c;
          if (disc < 0.0) return;
          float sq = sqrt(disc), t0 = max(-b - sq, 0.0), t1 = min(-b + sq, tmax);
          float d2 = b * b - (dot(ro, ro) - R * R);
          if (d2 > 0.0) { float tp = -b - sqrt(d2); if (tp > 0.0) t1 = min(t1, tp); }
          if (t1 <= t0) return;
          float dt = (t1 - t0) / float(SCATTER_STEPS);
          vec3 betaR = TAU0 / Hs;
          float cs = dot(rd, sunDir), ph = 0.75 * (1.0 + cs * cs) + 0.9 * pow(max(cs, 0.0), 24.0);
          for (int i = 0; i < SCATTER_STEPS; i++) {
            vec3 p = ro + rd * (t0 + (float(i) + 0.5) * dt);
            float dens = exp(-(length(p) - R) / Hs);
            vec3 stepT = exp(-betaR * dens * dt);
            float mu = dot(normalize(p), sunDir);
            vec3 Tsun = exp(-betaR * Hs * dens / max(mu + 0.12, 0.05));
            sum += Tr * (vec3(1.0) - stepT) * ph * Tsun * smoothstep(-0.16, 0.02, mu) * 3.2;
            Tr *= stepT;
          }
        }
        float bmask(vec3 d, vec3 B, float s) { return exp((dot(d, B) - 1.0) * s); }
#if HAS_THALASSA
        // ---- Thalassa IV geography: warped continental field + five regional height models (sea level = 0) ----
        float thalH(vec3 d, out vec4 w4, out float w5, out float ridO, out float rsO, float lod) {
          vec3 q = d + 0.22 * (vec3(fbm(d * 2.5 + 3.1), fbm(d * 2.5 + 7.7), fbm(d * 2.5 + 1.3)) - 0.5);   // domain warp: irregular coasts and region borders
          float cont = fbm(q * 2.2 + 11.0) - 0.5, mid = fbm(q * 9.0 + 4.0) - 0.5;
          float rid = 1.0 - abs(2.0 * fbm(q * 14.0 + 8.0) - 1.0);
          float wN = bmask(q, uBases[0], 6.5), wV = bmask(q, uBases[1], 6.5), wE = bmask(q, uBases[2], 6.5), wA = bmask(q, uBases[3], 5.5), wK = bmask(q, uBases[4], 6.5);
          float s = wN + wV + wE + wA + wK + 1e-4;
          w4 = vec4(wN, wV, wE, wA) / s; w5 = wK / s; rsO = clamp(s * 3.0, 0.0, 1.0); ridO = rid;
          float rid2 = lod > 0.5 ? 1.0 - abs(2.0 * fbm(q * 31.0 + 5.0) - 1.0) : rid;
          float fine = lod > 0.5 ? fbm(q * 40.0 + 2.0) - 0.5 : 0.0;
          float hB = cont * 1.2 + 0.2 * mid + 0.15 * rid * smoothstep(0.05, 0.3, cont);
          float a = cont * 1.1 + 0.09 + 0.3 * mid + 0.35 * bmask(q, uBases[0], 40.0);                         // Nerath: irregular coast, abrupt cliffs
          float hN = a > 0.0 ? 0.03 + a * 0.8 : a * 0.6;
          float st = (0.34 + 0.3 * cont + 0.12 * mid) * 7.0;                                                   // Valkor: stepped mesas, escarpments, dry valleys
          float hV = (floor(st) + smoothstep(0.35, 0.65, fract(st))) / 7.0 - 0.16 * smoothstep(0.72, 1.0, rid2);
          float hE = 0.16 + 0.1 * mid + 0.05 * fine + 0.3 * pow(max(rid, 0.0), 6.0) * smoothstep(-0.1, 0.1, cont) - 0.12 * bmask(q, uBases[2], 220.0);   // Erebus: volcanic plain, cones, excavation pit
          float isl = smoothstep(0.6, 0.72, fbm(q * 22.0 + 3.0));                                              // Azure: open ocean, scattered islands
          float hA = -0.3 + 0.45 * isl + 0.04 * mid;
          float hK = 0.22 + 0.55 * pow(max(rid, 0.0), 1.6) * (0.6 + 0.8 * (cont + 0.5)) + 0.16 * rid * rid2 + 0.08 * mid - 0.3 * smoothstep(0.55, 0.75, fbm(q * 5.0 + 9.0));   // Kharon: ridged ranges, deep valleys
          float h = mix(hB, w4.x * hN + w4.y * hV + w4.z * hE + w4.w * hA + w5 * hK, rsO) + 0.02 * fine;
          // deterministic levelled industrial plateaus at the five base coordinates (region-appropriate heights)
          h = mix(h, 0.045, smoothstep(0.99993, 0.99999, dot(d, uBases[0])));
          h = mix(h, 0.40, smoothstep(0.99993, 0.99999, dot(d, uBases[1])));
          h = mix(h, 0.05, smoothstep(0.99993, 0.99999, dot(d, uBases[2])));
          h = mix(h, 0.035, smoothstep(0.99993, 0.99999, dot(d, uBases[3])));
          h = mix(h, 0.62, smoothstep(0.99993, 0.99999, dot(d, uBases[4])));
          return h;
        }
#endif
        const float PI = 3.14159265;
        vec3 halfVec(vec3 a, vec3 b) { vec3 h = a + b; return h * inversesqrt(max(dot(h, h), 1e-8)); }
        vec3 safeNorm(vec3 v) { return v * inversesqrt(max(dot(v, v), 1e-20)); }
        float sat(float x) { return clamp(x, 0.0, 1.0); }

        // Direction to the key light from p: the dominant star (uSunPos.w = 1) or a directional key (w = 0).
        vec3 keyDir(vec3 p) { return safeNorm(uSunPos.xyz - p * uSunPos.w); }

        // Analytic sphere occlusion of the key light (eclipse), with a penumbra from the star's angular size.
        float keyShadow(vec3 p, vec3 L) {
          if (uOccluder.w <= 0.0) return 1.0;
          vec3 oc = uOccluder.xyz - p;
          float t = dot(oc, L);
          if (t <= 0.0) return 1.0;
          float dS = uSunPos.w > 0.5 ? length(uSunPos.xyz - p) : 1.0e12;
          if (t > dS) return 1.0;
          float b = sqrt(max(dot(oc, oc) - t * t, 0.0));
          float pen = max(t * uSunRadius / max(dS, 1.0), uOccluder.w * 0.002);
          return smoothstep(uOccluder.w - pen, uOccluder.w + pen, b);
        }

        // Cook-Torrance (GGX D, Smith-Schlick G, Schlick F) plus energy-balanced Lambert. Irradiance units:
        // white Lambert paint under unit light returns albedo * NdotL, so the specular lobe carries the PI.
        vec3 shadeDirect(vec3 N, vec3 V, vec3 L, vec3 diffCol, vec3 F0, float a) {
          float NdotL = dot(N, L);
          if (NdotL <= 0.0) return vec3(0.0);
          vec3 H = halfVec(L, V);
          float NdotV = max(dot(N, V), 1e-3), NdotH = max(dot(N, H), 0.0), VdotH = max(dot(V, H), 0.0);
          float a2 = a * a, dd = NdotH * NdotH * (a2 - 1.0) + 1.0;
          float D = a2 / (PI * dd * dd);
          float k = a * 0.5;
          float G = NdotL / (NdotL * (1.0 - k) + k) * NdotV / (NdotV * (1.0 - k) + k);
          vec3 F = F0 + (1.0 - F0) * pow(1.0 - VdotH, 5.0);
          vec3 spec = F * (D * G / (4.0 * NdotL * NdotV));
          return (diffCol * (1.0 - F) + spec * PI) * NdotL;
        }
        // Split-sum environment BRDF, analytic fit (Karis, mobile).
        vec3 envBRDF(vec3 F0, float rough, float NdotV) {
          vec4 r = rough * vec4(-1.0, -0.0275, -0.572, 0.022) + vec4(1.0, 0.0425, 1.04, -0.04);
          float a004 = min(r.x * r.x, exp2(-9.28 * NdotV)) * r.x + r.y;
          vec2 AB = vec2(-1.04, 1.04) * a004 + r.zw;
          return F0 * AB.x + AB.y;
        }
        // Three-colour hemisphere environment (up / horizon / down about uEnvAxis).
        vec3 hemi(vec3 d) {
          float t = dot(d, uEnvAxis);
          return t > 0.0 ? mix(uEnvHorizon, uEnvUp, t) : mix(uEnvHorizon, uEnvDown, -t);
        }
        // Local lights: point and spot (hangar work lights, test-thrust engine glow, hyperspace bands).
        vec3 shadeLocal(vec3 P, vec3 N, vec3 V, vec3 diffCol, vec3 F0, float a) {
          vec3 sum = vec3(0.0);
          for (int i = 0; i < MAX_POINTS; i++) {
            if (i >= uPointCount) break;
            vec3 lv = uPointPos[i].xyz - P;
            float d2 = max(dot(lv, lv), 1e-6), d = sqrt(d2);
            vec3 l = lv / d;
            float q = sat(d / max(uPointPos[i].w, 1e-3)), q2 = q * q;
            float win = sat(1.0 - q2 * q2); win *= win;
            float spot = uPointDir[i].w < -1.5 ? 1.0 : smoothstep(uPointDir[i].w, uPointDir[i].w + 0.18, dot(-l, uPointDir[i].xyz));
            float k = win * spot / (d2 + uPointSoft[i]);
            if (k <= 0.0) continue;
            // cheaper than the key light: Lambert + normalised Blinn-Phong with Schlick Fresnel
            float nl = max(dot(N, l), 0.0);
            vec3 h = normalize(l + V);
            float sh = 2.0 / max(a * a, 1e-3) - 2.0;
            vec3 F = F0 + (1.0 - F0) * pow(1.0 - max(dot(h, V), 0.0), 5.0);
            sum += (diffCol + F * ((sh + 8.0) / 8.0) * pow(max(dot(N, h), 0.0), sh)) * nl * uPointCol[i] * k;
          }
          return sum;
        }
        // Hyperspace light bands travelling down the corridor axis (period BAND_PERIOD s, spacing BAND_SPACING units).
        float bandAt(vec3 p) {
          float z = dot(p - uBandOrigin, uBandAxis);
          float c = 0.5 + 0.5 * cos(6.2831853 * fract(z / 140.0 + uTime / 3.0));
          float c2 = c * c, c4 = c2 * c2;
          return c4 * c4 * c4;
        }
        float hash2(vec2 p) { return fract(sin(dot(p, vec2(41.31, 289.17))) * 43758.5453); }

        void main() {
          vec3 N = normalize(vNormal);
          vec3 V = normalize(uCameraPos - vWorldPos);
          vec3 L = keyDir(vWorldPos);

          // Mode 5: planetary atmosphere shell (ray-marched scattering; front faces from space, back faces from inside)
          if (uShaderMode == 5) {
            bool outside = length(uCameraPos - uTC) > uTP.x + uTP.y;
            if (outside != (dot(N, V) > 0.0)) discard;
            vec3 Lp = keyDir(uTC);
            vec3 aS, aT;
            atmoScatter(uCameraPos - uTC, normalize(vWorldPos - uCameraPos), 1.0e9, Lp, aS, aT);
            float a = 1.0 - dot(aT, vec3(0.3333));
            if (a < 0.002) discard;
            float kI = dot(uSunColor, vec3(0.2126, 0.7152, 0.0722));
            gl_FragColor = vec4(min((1.0 - exp(-aS * 1.2 * kI)) / max(a, 0.03), vec3(4.0)), clamp(a, 0.0, 1.0));
            return;
          }

          // Mode 3: hyperspace corridor. A near-black fold: faint filaments, broad soft bands that pass about every
          // 3 s (the hull is lit by the same bands), the far end tinted toward the destination star (uAccentColor).
          if (uShaderMode == 3) {
            float z = dot(vWorldPos - uBandOrigin, uBandAxis);
            float ang = atan(vLocalPos.z, vLocalPos.x);
            vec3 fp = vec3(cos(ang) * 2.2, sin(ang) * 2.2, z * 0.018 - uTime * 0.35);
            float fil = noise(fp) * 0.65 + noise(fp * 2.7 + 5.0) * 0.35;
            fil = smoothstep(0.52, 0.9, fil);
            float band = bandAt(vWorldPos);
            float ahead = smoothstep(60.0, 300.0, z);
            float meniscusZ = mix(330.0, -40.0, sat(uOpacity / 0.88));
            float mz = (z - meniscusZ) / 5.0;
            float men = abs(uSeed - 4.0) < 0.5 ? exp(-mz * mz) : 0.0;   // uSeed carries the hyperspace stage
            vec3 col = uColor * (0.035 + 0.09 * fil + 0.22 * band) + uAccentColor * ahead * 0.10 + vec3(men * 1.2);
            float edgeFade = smoothstep(0.0, 0.18, vUv.y) * smoothstep(1.0, 0.78, vUv.y);
            gl_FragColor = vec4(col * min(uHyperIntensity, 1.0), edgeFade * uOpacity);
            return;
          }

          // Mode 2: planetary rings. Ice and silicate tones (never the authored cyan), lit from both faces,
          // forward-scattering brightening when backlit, the parent planet's shadow across them.
          if (uShaderMode == 2) {
            float radial = vUv.y;
            float edgeFade = smoothstep(0.0, 0.09, radial) * smoothstep(1.0, 0.90, radial);
            float bands = sin(radial * 16.0 + uSeed * 2.0) * 0.5 + 0.5;
            float fine = sin(radial * 36.0) * 0.5 + 0.5;
            float finer = sin(radial * 157.0 + uSeed) * 0.5 + 0.5;
            float cassiniGap = smoothstep(0.015, 0.045, abs(radial - 0.62));
            vec3 mineral = mix(SRGB(vec3(0.788, 0.761, 0.706)), SRGB(vec3(0.557, 0.541, 0.51)), fine * 0.55 + finer * 0.25);
            vec3 ringCol = mix(mineral, mineral * normalize(uColor + 0.05) * 1.7, 0.12);
            float back = pow(sat(dot(-V, L)), 6.0);
            float lit = 0.12 + 0.88 * abs(dot(N, L));
            vec3 centre = vModel.xyz;
            float sh = length(uOccluder.xyz - centre) < uOccluder.w * 0.5 ? keyShadow(vWorldPos, L) : 1.0;
            vec3 col = ringCol * uSunColor * lit * (1.0 + 2.2 * back) * sh + ringCol * uAmbient;
            gl_FragColor = vec4(col, edgeFade * cassiniGap * (0.38 + 0.48 * bands) * (0.85 + 0.3 * finer) * uOpacity);
            return;
          }

          // Mode 4: legacy hangar deck shader (no longer used by the hangar kit): plain lit composite.
          if (uShaderMode == 4) {
            vec3 albedo = uColor;
            vec3 col = albedo * (uAmbient + hemi(N)) + shadeLocal(vWorldPos, N, V, albedo, vec3(0.04), 0.5)
                     + shadeDirect(N, V, L, albedo, vec3(0.04), 0.5) * uSunColor;
            gl_FragColor = vec4(col, uOpacity);
            return;
          }

          // Mode 1: Procedural Celestial Body (Planets & Stars)
          if (uShaderMode == 1) {
            vec3 normSphere = normalize(vLocalPos);
            float n = fbm(normSphere * 3.8 + vec3(uSeed * 3.1, 0.0, uSeed));
            float n2 = fbm(normSphere * 9.5 - vec3(uTime * 0.00004, uSeed, 0.0));
            vec3 surf = mix(uColor, uSecondaryColor, smoothstep(0.32, 0.68, n));
            float water = 0.0, cloudCover = 0.0;

            if (uPlanetType == 3) {
              // Star: limb-darkened photosphere I = 1 - 0.6 (1 - mu), faint slow granulation, the core clipped to
              // white by the tone curve, the blackbody colour (uColor) surviving toward the limb.
              float mu = sat(dot(N, V));
              float limb = 1.0 - 0.6 * (1.0 - mu);
              float gran = 1.0 + 0.05 * (noise(normSphere * 60.0 + vec3(uTime * 0.02)) * 2.0 - 1.0);
              vec3 tint = mix(vec3(1.0), uColor, 0.45 + 0.55 * (1.0 - mu));
              gl_FragColor = vec4(tint * (26.0 * limb * limb * gran), 1.0);
              return;
            } else if (uPlanetType == 1) {
              // Ocean world with continents & clouds
              float land = smoothstep(0.47, 0.52, n);
              water = 1.0 - land;
              surf = mix(uColor, uSecondaryColor, land);
              cloudCover = smoothstep(0.52, 0.76, n2);
              surf = mix(surf, SRGB(vec3(0.95, 0.98, 1.0)), cloudCover * 0.65);
            } else if (uPlanetType == 2) {
              // Gas Giant with atmospheric latitude bands
              float bands = sin(normSphere.y * 18.0 + n * 4.5) * 0.5 + 0.5;
              surf = mix(uColor, uSecondaryColor, bands);
              surf = mix(surf, uAccentColor, smoothstep(0.65, 0.85, n2) * 0.45);
            } else {
              // Rocky / Desert / Ice craters
              float craters = smoothstep(0.4, 0.6, n2);
              surf = mix(surf * 0.72, surf * 1.15, craters);
            }

            // Surface LOD: finer octaves fade in continuously as the camera closes (no popping)
            float camD = length(uCameraPos - vWorldPos);
            float w1 = 1.0 - smoothstep(40000.0, 600000.0, camD);
            if (w1 > 0.002 && uPlanetType != 4) {
              vec3 surf0 = surf;
              float w2 = 1.0 - smoothstep(9000.0, 120000.0, camD);
              float w3 = 1.0 - smoothstep(1200.0, 25000.0, camD);
              vec3 q = normSphere + vec3(uSeed);
              float d1 = fbm(q * 48.0);
              float d2 = w2 > 0.01 ? fbm(q * 210.0 + 7.0) : 0.5;
              float d3 = w3 > 0.01 ? fbm(q * 900.0 + 13.0) : 0.5;
              float det = (d1 - 0.5) + (d2 - 0.5) * w2 * 0.6 + (d3 - 0.5) * w3 * 0.4;
              float ridge = 1.0 - abs(2.0 * d1 - 1.0);
              if (uPlanetType == 1) {
                float coast = smoothstep(0.47, 0.52, n + det * 0.18);
                vec3 deep = uColor * 0.55;
                vec3 shallow = mix(uColor, SRGB(vec3(0.2, 0.55, 0.7)), 0.45);
                vec3 ocean = mix(deep, shallow, smoothstep(0.30, 0.50, n + det * 0.1));
                vec3 land = mix(uSecondaryColor * 0.8, SRGB(vec3(0.45, 0.40, 0.30)), smoothstep(0.55, 0.75, n + ridge * 0.15));
                land = mix(land, SRGB(vec3(0.9, 0.95, 1.0)), smoothstep(0.78, 0.9, n + ridge * 0.2) * 0.8);
                surf = mix(ocean, land * (0.85 + det * 0.5), coast);
                water = 1.0 - coast;
                float clouds2 = smoothstep(0.52, 0.76, n2 + det * 0.15);
                cloudCover = clouds2 * 0.6 * (1.0 - 0.5 * w3);
                surf = mix(surf, SRGB(vec3(0.95, 0.98, 1.0)), cloudCover);
              } else if (uPlanetType == 2) {
                float bands2 = sin((normSphere.y + (d1 - 0.5) * 0.05 + (d2 - 0.5) * w2 * 0.02) * 40.0 + d1 * 6.0) * 0.5 + 0.5;
                surf = mix(surf, mix(uColor, uSecondaryColor, bands2), 0.55) * (0.9 + det * 0.35);
              } else {
                float relief = ridge * 0.55 + det * 0.45;
                surf = mix(surf * 0.7, surf * 1.2, relief);
                float strata = sin((normSphere.y + d1 * 0.03) * 420.0) * 0.5 + 0.5;
                surf *= 0.9 + 0.1 * strata * w2;
                surf = mix(surf, uAccentColor * 0.9, smoothstep(0.78, 0.95, ridge) * 0.25);
              }
              surf = mix(surf0, surf, w1);
            }

            float oceanRough = 0.16;
#if HAS_THALASSA
            if (uPlanetType == 4) {
              vec4 w4; float w5, rid, rs;
              float hh = thalH(normSphere, w4, w5, rid, rs, 1.0);
              // relief shading: height gradient along the local tangent plane, rotated into world space with the planet's spin
              vec3 t1 = normalize(cross(normSphere, vec3(0.0, 1.0, 0.0013))), t2 = cross(normSphere, t1);
              vec4 w4b; float w5b, rb, rsb;
              float e = 0.004, hx = thalH(normalize(normSphere + t1 * e), w4b, w5b, rb, rsb, 0.0), hy = thalH(normalize(normSphere + t2 * e), w4b, w5b, rb, rsb, 0.0);
              vec3 g = ((hx - hh) * t1 + (hy - hh) * t2) / e;
              g = vec3(g.x * uTRot.x + g.z * uTRot.y, g.y, -g.x * uTRot.y + g.z * uTRot.x);
              N = normalize(N - 0.04 * g * (hh > 0.0 ? 1.0 : 0.15));
              float dpt = clamp(-hh / 0.32, 0.0, 1.0);
              vec3 waterCol = mix(SRGB(vec3(0.06, 0.36, 0.48)), SRGB(vec3(0.012, 0.05, 0.16)), pow(dpt, 0.5));
              waterCol = mix(waterCol, SRGB(vec3(0.16, 0.52, 0.54)), w4.w * smoothstep(0.14, 0.0, dpt) * 0.7);
              float lo = clamp(hh * 1.6, 0.0, 1.0);
              vec3 cB = mix(SRGB(vec3(0.24, 0.33, 0.2)), SRGB(vec3(0.42, 0.39, 0.33)), lo);
              vec3 cN = mix(SRGB(vec3(0.25, 0.34, 0.23)), SRGB(vec3(0.5, 0.5, 0.48)), smoothstep(0.05, 0.3, hh) * (0.5 + 0.5 * rid));
              vec3 cV = mix(SRGB(vec3(0.55, 0.42, 0.28)), SRGB(vec3(0.66, 0.54, 0.4)), 0.5 + 0.25 * sin(hh * 110.0));
              vec3 cE = mix(SRGB(vec3(0.045, 0.04, 0.042)), SRGB(vec3(0.4, 0.17, 0.07)), smoothstep(0.7, 0.95, rid) * 0.55);
              vec3 cA = SRGB(vec3(0.24, 0.45, 0.22));
              vec3 cK = mix(SRGB(vec3(0.16, 0.18, 0.17)), SRGB(vec3(0.42, 0.42, 0.45)), smoothstep(0.2, 0.6, hh));
              cK = mix(cK, SRGB(vec3(0.92, 0.95, 1.0)), smoothstep(0.62, 0.82, hh + 0.1 * (rid - 0.5)));
              vec3 land = mix(cB, w4.x * cN + w4.y * cV + w4.z * cE + w4.w * cA + w5 * cK, rs);
              land = mix(SRGB(vec3(0.68, 0.64, 0.5)), land, smoothstep(0.0, 0.012, hh));
              water = 1.0 - smoothstep(-0.004, 0.004, hh);
              surf = mix(land, waterCol, water);
              // fine detail fades in with proximity (continuous, no popping)
              float l2 = 1.0 - smoothstep(9000.0, 120000.0, camD), l3 = 1.0 - smoothstep(1200.0, 25000.0, camD);
              if (l2 > 0.01) surf *= 0.88 + 0.24 * mix(0.5, fbm(normSphere * 180.0), l2) + 0.16 * (l3 > 0.01 ? fbm(normSphere * 900.0) - 0.5 : 0.0) * l3;
              // industrial apron tint where the levelled plateau meets each base
              float bm = max(max(smoothstep(0.99993, 0.99999, dot(normSphere, uBases[0])), smoothstep(0.99993, 0.99999, dot(normSphere, uBases[1]))), max(max(smoothstep(0.99993, 0.99999, dot(normSphere, uBases[2])), smoothstep(0.99993, 0.99999, dot(normSphere, uBases[3]))), smoothstep(0.99993, 0.99999, dot(normSphere, uBases[4]))));
              surf = mix(surf, SRGB(vec3(0.4, 0.42, 0.44)), bm * 0.7);
              // clouds drift independently of the surface (and slowly thin out close to the ground)
              vec3 cq = normSphere * 5.0 + vec3(uTime * 0.00008, uSeed, 0.0);
              float cl = fbm(cq) + 0.18 * (fbm(normSphere * 19.0 - vec3(uTime * 0.00012, 0.0, uSeed)) - 0.5);
#if CLOUD_SHADOWS
              // cloud shadows: the same layer sampled toward the sun darkens the ground beneath
              vec3 Ls = keyDir(vWorldPos);
              vec3 Lloc = vec3(Ls.x * uTRot.x - Ls.z * uTRot.y, Ls.y, Ls.x * uTRot.y + Ls.z * uTRot.x);
              float csh = smoothstep(0.55, 0.78, fbm(cq + Lloc * 0.035));
              surf *= 1.0 - 0.25 * csh * (1.0 - smoothstep(0.55, 0.78, cl));
#endif
              cloudCover = smoothstep(0.55, 0.78, cl) * 0.8 * (1.0 - 0.6 * l3);
              surf = mix(surf, SRGB(vec3(0.96, 0.98, 1.0)), cloudCover);
              // wind roughness: calm patches glint sharply, rough water spreads the glint
              oceanRough = 0.08 + 0.12 * noise(normSphere * 70.0 + vec3(0.0, uTime * 0.0003, 0.0));
            }
#endif
            water *= 1.0 - cloudCover;

            float NdotL = dot(N, L);
            float sunUp = dot(normalize(vNormal), L);
            // soft terminator whose width follows the atmosphere's density
            float wrap = 0.06 * uAtmoTint.a;
            float diff = sat((NdotL + wrap) / (1.0 + wrap));
            float sh = length(uOccluder.xyz - vModel.xyz) < uOccluder.w * 0.01 ? 1.0 : keyShadow(vWorldPos, L);   // a planet never eclipses itself
            vec3 lit = surf * diff * uSunColor * sh + surf * uAmbient * 0.25;
            // ocean: GGX sun glint, Fresnel sky reflection
            if (water > 0.001) {
              vec3 F0w = vec3(0.02);
              vec3 g = shadeDirect(N, V, L, vec3(0.0), F0w, oceanRough * oceanRough);
              float fr = 0.02 + 0.98 * pow(1.0 - sat(dot(N, V)), 5.0);
              lit += water * (g * uSunColor * sh + fr * uAtmoTint.rgb * uAtmoTint.a * 0.35 * smoothstep(-0.1, 0.3, sunUp) * uSunColor);
            }
            // atmosphere limb: Rayleigh tint on the day side, warm at the terminator, path length grows toward the limb
            if (uAtmoTint.a > 0.0) {
              float mu = sat(dot(normalize(vNormal), V));
              float path = pow(1.0 - mu, 3.0);
              float day = smoothstep(-0.22, 0.3, sunUp);
              vec3 tint = mix(SRGB(vec3(1.0, 0.52, 0.25)), uAtmoTint.rgb, smoothstep(-0.05, 0.35, sunUp));
              lit = mix(lit, tint * day * uSunColor * 0.6, path * 0.55 * uAtmoTint.a);
              lit += tint * path * day * uSunColor * 0.55 * uAtmoTint.a;
            }
            // Atmospheric haze: inside an atmosphere distant ground washes out toward the sky colour (map-like view)
            float haze = (1.0 - exp(-camD * uAtmoDens)) * uAtmoK;
            lit = mix(lit, uAtmoCol * (0.55 + 0.45 * smoothstep(-0.15, 0.25, sunUp)), haze);
#if HAS_THALASSA
            if (uPlanetType == 4 && length(uCameraPos - uTC) < uTP.x + uTP.y) { // camera inside the atmosphere: aerial perspective along the ray to this fragment
              vec3 aS, aT; atmoScatter(uCameraPos - uTC, (vWorldPos - uCameraPos) / camD, camD, keyDir(uTC), aS, aT);
              lit = lit * aT + (1.0 - exp(-aS * 1.2));
            }
#endif
            gl_FragColor = vec4(lit, uOpacity);
            return;
          }

          // Mode 0: PBR hull and architecture. GGX + Lambert from the single key light with an analytic eclipse,
          // near-black ambient, a 3-colour hemisphere environment through the split-sum BRDF, planet-shine fill,
          // local lights, hyperspace bands. Panel seams are procedural (uPanelSize > 0) and fade with distance.
          vec3 baseCol = uColor;
          if (uDecalPattern == 1) {
            float s = step(0.18, abs(vLocalPos.x)) * (1.0 - step(0.34, abs(vLocalPos.x)));
            baseCol = mix(baseCol, uAccentColor, s * 0.85);
          } else if (uDecalPattern == 2) {
            float chev = step(abs(vLocalPos.x) * 0.8 - vLocalPos.z * 0.35, 0.25) * step(-0.25, abs(vLocalPos.x) * 0.8 - vLocalPos.z * 0.35);
            baseCol = mix(baseCol, uAccentColor, chev * 0.9);
          } else if (uDecalPattern == 3) {
            float tip = step(1.6, abs(vLocalPos.x));
            baseCol = mix(baseCol, uAccentColor, tip * 0.9);
          } else if (uDecalPattern == 4) {
            float band = step(0.35, vLocalPos.x) * step(vLocalPos.x, 1.05);
            baseCol = mix(baseCol, uSecondaryColor, band * 0.95);
          }

          float rough = uRoughness;
          float camD = length(uCameraPos - vWorldPos);
          vec3 ln = normalize(vLocalNormal + vec3(1e-6));
          if (uPanelSize > 0.0) {
            float sc = vModel.w;
            float pix = camD / (max(sc, 1e-6) * 700.0 * uPanelSize);          // one pixel, in panel cells
            float fade = 1.0 - smoothstep(0.03, 0.11, pix);
            if (fade > 0.0) {
              vec3 lp = vLocalPos / uPanelSize, an = abs(ln);
              vec2 uv = an.x > an.y && an.x > an.z ? lp.zy : (an.y > an.z ? lp.xz : lp.xy);
              uv.x += 0.5 * step(0.5, hash2(vec2(floor(uv.y), 7.0)));   // some rows offset, not a brick pattern
              vec2 f = abs(fract(uv) - 0.5);
              float edge = 0.5 - max(f.x, f.y);
              float seam = 1.0 - smoothstep(0.004, 0.004 + pix, edge);
              float h = hash2(floor(uv) + vec2(floor(an.x * 2.0), floor(an.z * 2.0)));
              baseCol *= 1.0 + fade * ((h - 0.5) * 0.05 - 0.28 * seam);
              rough += fade * ((h - 0.5) * 0.12 + 0.2 * seam);
            }
            // grime on undersides and aft surfaces: broken, never on emissives
            float grime = noise(vLocalPos * 1.7) * smoothstep(0.25, -0.9, ln.y);
            baseCol *= 1.0 - 0.14 * grime;
            rough += 0.12 * grime;
          }
          rough = clamp(rough, 0.12, 1.0);
          float a = rough * rough;
          vec3 F0 = mix(vec3(0.04), baseCol, uMetalness);
          vec3 diffCol = baseCol * (1.0 - uMetalness);
          float NdotV = max(dot(N, V), 1e-3);

          vec3 direct = shadeDirect(N, V, L, diffCol, F0, a) * uSunColor * keyShadow(vWorldPos, L);
          // cavity: undersides and recesses see less of the environment
          float cavity = 1.0 - 0.15 * smoothstep(0.3, -0.9, ln.y);
          vec3 R = reflect(-V, N);
          vec3 envAvg = (uEnvUp + uEnvDown) * 0.25 + uEnvHorizon * 0.5;
          vec3 envSpec = mix(hemi(R), envAvg, rough) * envBRDF(F0, rough, NdotV);
          vec3 indirect = (diffCol * (uAmbient + hemi(N)) + envSpec + uAmbient * F0 * 0.5) * cavity;
          vec3 fill = diffCol * uFillColor * sat(dot(N, uFillDir) * 0.8 + 0.2);
          vec3 local = vec3(0.0), bands = vec3(0.0);
          if (uPointCount > 0) local = shadeLocal(vWorldPos, N, V, diffCol, F0, a);
          if (uBandColor.r + uBandColor.g + uBandColor.b > 0.0) bands = diffCol * uBandColor * bandAt(vWorldPos) * (0.25 + 0.75 * (1.0 - abs(dot(N, uBandAxis))));
          vec3 emissiveTerm = uEmissive * uEmissiveIntensity;

          gl_FragColor = vec4(direct + indirect + fill + local + bands + emissiveTerm, uOpacity);
        }
      `;

/** Local lights per draw (hangar work lights, engine test glow); engine/light.js MAX_POINT_LIGHTS. */
export const MAX_POINTS = 6;

/** Mode ids of the original uShaderMode switch. 'thalassa' is mode 1 with uPlanetType fixed to 4. */
export const MESH_MODES = { hull: 0, planet: 1, ring: 2, tunnel: 3, floor: 4, atmosphere: 5, thalassa: 1 };

/** Program key for a material: one specialised program per mode, Thalassa separate from other planets. */
export function meshProgramKey(material) {
  const t = material && material.type;
  if (t === 'planet') return material.planetType === 4 ? 'thalassa' : 'planet';
  if (t === 'ring' || t === 'tunnel' || t === 'floor' || t === 'atmosphere') return t;
  return 'hull';
}

/**
 * Specialised mesh shader source. key is a MESH_MODES name, or 'unified' for the original
 * uniform-dispatch shader (kept for comparison). opts: { octaves = 4, scatterSteps = 10, cloudShadows = false }.
 * @returns {{vs:string, fs:string, defines:object}}
 */
export function meshProgramSource(key, opts = {}) {
  const octaves = Math.max(1, Math.min(8, opts.octaves | 0 || 4));
  const steps = Math.max(1, Math.min(16, opts.scatterSteps | 0 || 10));
  // The tunnel keeps full octaves at every tier (it no longer calls fbm, so this costs nothing).
  const defines = { FBM_OCTAVES: key === 'tunnel' ? 4 : octaves, SCATTER_STEPS: steps, HAS_THALASSA: key === 'thalassa' || key === 'unified' ? 1 : 0, MAX_POINTS, CLOUD_SHADOWS: opts.cloudShadows ? 1 : 0 };
  let fs = meshFS;
  if (key !== 'unified') {
    if (!(key in MESH_MODES)) throw new Error('meshProgramSource: unknown mode ' + key);
    fs = fs.replace(/uniform int uShaderMode;[^\n]*/, `const int uShaderMode = ${MESH_MODES[key]};`);
    if (key === 'thalassa') fs = fs.replace('uniform int uPlanetType;', 'const int uPlanetType = 4;');
  }
  return { vs: meshVS, fs, defines };
}
