// GLSL: starfield point sprites.
// Each star's magnitude, colour and band membership come from a hash of its authored position, so the field is
// stable and needs no special geometry. Magnitudes follow count ~ 10^(0.45 m) on [-1, 7.5]; brightness is flux
// (10^(-0.4 m)), not size. Stars sit at infinity around the camera (no parallax). The visibility floor rises as
// exposure drops, so near a star or over a lit planet only the brightest few remain. Hyperspace stage 3 adds
// relativistic aberration (uAberration = beta) with a Doppler tint.

export const starVS = `
        attribute vec3 aPosition;
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aParallax;

        uniform mat4 uView;
        uniform mat4 uProj;
        uniform vec3 uShipPos;
        uniform vec3 uCameraPos;
        uniform vec3 uShipForward;     // travel direction (aberration)
        uniform vec3 uBandNormal;      // galactic band pole
        uniform float uStreakFactor;
        uniform float uFieldRadius;
        uniform float uStarFade;
        uniform float uAberration;

        varying vec3 vColor;
        varying float vFlux;

        float h1(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }

        void main() {
          vec3 rel = mod(aPosition - uShipPos * aParallax * 0.02 + uFieldRadius, uFieldRadius * 2.0) - uFieldRadius;
          vec3 d = rel * inversesqrt(max(dot(rel, rel), 1e-6));
          float u1 = h1(aPosition), u2 = h1(aPosition.yzx + 17.0), u3 = h1(aPosition.zxy - 5.0), u4 = h1(aPosition * 1.37 + 3.0);
          float m = log(u1 * 2370.6 + 0.3548) / 1.036163;                  // inverse CDF of 10^(0.45 m), m in [-1, 7.5]
          if (m > 4.0 && u2 < 0.6) {                                       // galactic band: most faint stars within ~15 deg
            float s = dot(d, uBandNormal);
            vec3 q = d - uBandNormal * s * (1.0 - 0.26 * sqrt(u3));
            d = q * inversesqrt(max(dot(q, q), 1e-6));
          }
          float flux = pow(10.0, -0.4 * m);
          // colour: 70 % white to yellow-white, 20 % orange, 8 % blue-white, 2 % red (saturation <= 0.25)
          vec3 c = u4 < 0.70 ? mix(vec3(0.973, 0.969, 1.0), vec3(1.0, 0.957, 0.918), u3)
                 : u4 < 0.90 ? vec3(1.0, 0.86, 0.72)
                 : u4 < 0.98 ? vec3(0.80, 0.85, 1.0) : vec3(1.0, 0.78, 0.64);
          float b = uAberration;
          if (b > 0.0) {
            float cs = dot(d, uShipForward);
            float c2 = (cs + b) / (1.0 + b * cs);
            vec3 perp = d - uShipForward * cs;
            float pl = length(perp);
            if (pl > 1e-5) d = uShipForward * c2 + perp / pl * sqrt(max(0.0, 1.0 - c2 * c2));
            float D = sqrt(max(1.0 - b * b, 1e-4)) / max(1.0 - b * c2, 1e-3);   // Doppler factor
            flux *= clamp(D * D, 0.2, 4.0);
            c = mix(c, D > 1.0 ? vec3(0.72, 0.8, 1.0) : vec3(1.0, 0.7, 0.55), clamp(abs(D - 1.0) * 0.5, 0.0, 0.6));
          }
          vColor = pow(c, vec3(2.2));
          vFlux = flux * 3.0 * uStarFade;
          gl_Position = uProj * uView * vec4(uCameraPos + d * 4.0e5, 1.0);
          float size = 1.0 + 0.6 * smoothstep(5.0, 2.0, m) + 0.9 * smoothstep(1.8, -1.0, m);
          gl_PointSize = size * (1.0 + min(uStreakFactor, 1.5) * 0.25);
        }
      `;

export const starFS = `
        precision mediump float;
        varying vec3 vColor;
        varying float vFlux;
        void main() {
          vec2 c = gl_PointCoord - vec2(0.5);
          float r2 = dot(c, c) * 4.0;
          if (r2 > 1.0) discard;
          float L = vFlux * exp(-r2 * 3.0);
          // Visibility floor after exposure: rises steeply as exposure drops (deep space 1.8 shows m ~ 6,
          // near a star 0.55 leaves m < 2).
          float floorL = 0.012 * pow(1.8 / max(uExposure, 0.05), 2.5);
          float vis = smoothstep(floorL, floorL * 2.5, L * uExposure);
          if (vis <= 0.0) discard;
          gl_FragColor = vec4(vColor * L, vis);
        }
      `;
