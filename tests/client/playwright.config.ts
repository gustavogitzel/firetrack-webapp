import { defineConfig } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const origin = 'http://127.0.0.1:5181';

export default defineConfig({
  testDir: '.',
  outputDir: './test-results',
  workers: 1,
  use: {
    baseURL: origin,
    channel: process.env.PLAYWRIGHT_CHANNEL,
  },
  webServer: {
    command: 'npm run dev -- --host 127.0.0.1 --port 5181 --strictPort',
    cwd: fileURLToPath(new URL('../../', import.meta.url)),
    url: origin,
    env: { VITE_API_BASE_URL: origin, VITE_RISK_FORECAST_ENABLED: 'true' },
  },
});
