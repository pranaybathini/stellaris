// GLSL: 3D line streaks (acceleration and hyperspace filaments).

// 3. 3D Line Streak Shader (for Acceleration & Infinite Hyperspace Filaments)
export const lineVS = `
        attribute vec3 aPosition;
        attribute vec3 aColor;
        uniform mat4 uView;
        uniform mat4 uProj;
        varying vec3 vColor;
        void main() {
          vColor = pow(max(aColor, vec3(0.0)), vec3(2.2)); // sRGB vertex colour -> linear
          gl_Position = uProj * uView * vec4(aPosition, 1.0);
        }
      `;

export const lineFS = `
        precision mediump float;
        varying vec3 vColor;
        uniform float uLineAlpha;
        void main() {
          gl_FragColor = vec4(vColor, uLineAlpha);
        }
      `;
