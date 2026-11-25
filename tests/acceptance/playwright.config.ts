import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  outputDir: '../../test-results/p5404',
  timeout: 120_000,
  expect: { timeout: 10_000 },
  workers: 1,
  use: {
    baseURL: 'http://127.0.0.1:5173',
    viewport: { width: 1440, height: 900 },
    timezoneId: 'America/Sao_Paulo',
    locale: 'pt-BR',
    channel: process.env.PLAYWRIGHT_CHANNEL,
  },
});
