// GLSL: star glare billboard (corona + halo + a point core for stars too small to resolve).
// Drawn additively after the opaque pass with the depth test on, so a planet in front hides it.
// Angles are in radians from the star centre; uStarAng is the star's angular radius.

export const glareVS = `
        attribute vec3 aPosition;          // quad corner in [-1, 1]^2 (z unused)
        uniform mat4 uView;
        uniform mat4 uProj;
        uniform vec3 uCameraPos;
        uniform vec3 uCenter;
        uniform float uSize;               // quad half-size in world units
        varying vec2 vAng;
        varying vec2 vQuad;
        void main() {
          vQuad = aPosition.xy;
          vec3 right = vec3(uView[0][0], uView[1][0], uView[2][0]);
          vec3 up = vec3(uView[0][1], uView[1][1], uView[2][1]);
          vec3 p = uCenter + (right * aPosition.x + up * aPosition.y) * uSize;
          float d = max(length(uCenter - uCameraPos), 1e-3);
          vAng = aPosition.xy * (uSize / d);
          gl_Position = uProj * uView * vec4(p, 1.0);
        }
      `;

export const glareFS = `
        precision highp float;
        varying vec2 vAng;
        varying vec2 vQuad;
        uniform vec3 uColor;               // linear blackbody colour
        uniform float uStarAng;
        uniform float uGain;
        void main() {
          float th = length(vAng);
          float a = th / max(uStarAng, 1e-6);           // in star radii
          float outside = smoothstep(0.98, 1.04, a);
          float corona = exp(-(a - 1.0) * 3.5) * 2.2 * outside;
          float halo = 0.3 / (1.0 + a * a);
          float core = exp(-th * th / (0.0035 * 0.0035)) * 3.0;          // unresolved star: ~0.2 deg soft point
          float wide = 0.06 / (1.0 + (th * th) / (0.02 * 0.02));          // veiling glare, a few degrees
          float edge = 1.0 - smoothstep(0.55, 1.0, length(vQuad));
          float L = (corona + halo * outside + core + wide) * uGain * edge;
          gl_FragColor = vec4(uColor * L, 1.0);
        }
      `;
