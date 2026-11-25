import { expect, test } from '@playwright/test';
import { isolateBasemapAndTelemetry } from '../client/forecast-map.support';

test('default distribution exposes only the observational controls', async ({ page }) => {
  test.skip(process.env.RISK_ACCEPTANCE_SCENARIO !== 'disabled', 'Requires the default production build');
  await isolateBasemapAndTelemetry(page);
  const riskRequests: string[] = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/v1/risk/')) riskRequests.push(request.url());
  });
  await page.goto('/');
  await expect(page.locator('script[type=module][src^="/assets/"]')).toHaveCount(1);
  const workerPath = () => page.workers().map(worker => new URL(worker.url()).pathname)
    .find(path => /^\/assets\/maplibre-gl-worker-[^/]+\.js$/.test(path));
  await expect.poll(workerPath).toBeTruthy();
  const worker = await page.request.get(workerPath()!);
  expect(worker.ok()).toBe(true);
  expect(worker.headers()['content-type']).toMatch(/javascript/);
  await page.getByRole('button', { name: 'Camadas & Satélites' }).click();
  await expect(page.getByRole('heading', { name: 'Camadas & Sensores' })).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Risco Futuro' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Mapa em Tempo Real' }).click();
  await page.getByRole('button', { name: 'Focos', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Controles de Risco Futuro' })).toHaveCount(0);
  expect(riskRequests).toEqual([]);
});
