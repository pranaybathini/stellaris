import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    target: 'es2020',
    // three.js is most of the bundle; one cached file loads faster than many small ones here.
    chunkSizeWarningLimit: 900
  }
});
