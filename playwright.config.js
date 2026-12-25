import { defineConfig } from '@playwright/test';

// CI runners have no GPU, so Chromium renders WebGL in software (SwiftShader).
export const chromiumArgs = ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--use-angle=swiftshader', '--autoplay-policy=no-user-gesture-required'];

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 120_000,
  // Stops a hung run instead of letting it spin.
  globalTimeout: 15 * 60_000,
  retries: 0,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:4173',
    viewport: { width: 960, height: 540 },
    // CHROMIUM_PATH points at a local Chromium build when Playwright's own browser download is unavailable.
    launchOptions: { args: chromiumArgs, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) },
    trace: 'off',
    screenshot: 'off',
    video: 'off'
  },
  webServer: {
    command: 'npx next start --port 4173 --hostname 127.0.0.1',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: true,
    timeout: 60_000
  }
});
