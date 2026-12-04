import { test, expect } from '@playwright/test';
import type { NationalForecast } from '../../src/features/risk/api/useLocalNationalForecast';

const api = 'http://127.0.0.1:8000/api/v1';
test.use({ baseURL: 'http://127.0.0.1:5173', channel: process.env.PLAYWRIGHT_CHANNEL,
  timezoneId: 'Asia/Tokyo', viewport: { width: 1440, height: 900 } });

test('a linha do tempo compara as detecções do dia com os alertas do histórico', async ({ page, request }, testInfo) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  const archiveCalls: string[] = [];
  const detectionCalls: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', r => {
    if (r.url().includes('/national-24h/timeline?')) archiveCalls.push(r.url());
    if (r.url().includes('/fire-events/timeline?')) detectionCalls.push(r.url());
  });
  await page.goto('/');
  const filters = page.getByRole('button', { name: /^Filtros/ });
  await filters.click();
  await page.locator('input[type=date]').nth(0).fill('2026-01-01');
  await page.locator('input[type=date]').nth(1).fill('2026-12-04');
  await filters.click();
  const toggle = page.getByRole('button', { name: 'Previsões', exact: true });
  const observations = page.waitForResponse(r => r.url().includes('/fire-events/timeline?'), { timeout: 95_000 });
  await toggle.click();
  const { frames } = await (await observations).json() as { frames: [number, number, number][] };
  const slider = page.getByRole('slider', { name: /Posição na linha do tempo/ });
  const trail = page.getByTitle('Persistência do rastro de fogo');
  for (const day of ['2026-03-31', '2026-11-28', '2026-11-29']) {
    const index = frames.findIndex(([ts]) => new Date(ts * 1000).toISOString().startsWith(day));
    expect(index).toBeGreaterThanOrEqual(0);
    expect(frames[index][2]).toBeGreaterThan(0);
    await slider.fill(String(index));
    const recent = frames.slice(index - 2, index + 1);
    const stats = [1, 2].map(col => recent.reduce((sum, frame) => sum + frame[col], 0).toLocaleString('pt-BR'));
    const counter = page.getByText(`${stats[0]} ev · ${stats[1]} focos`, { exact: false });
    await expect(counter).toBeVisible();
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await expect(counter).toBeVisible();
    await expect(trail).toHaveText('3d');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(trail).toHaveText('3d');
    await expect(counter).toBeVisible();
    await expect(slider).toHaveValue(String(index));
    const endpoint = api + '/risk/local/national-24h';
    const catalog = await (await request.get(endpoint + '/issues', { params: { day } })).json();
    const run = catalog.prior_run_id ?? catalog.prior_reconstruction_id ?? catalog.issues[0]?.run_id;
    if (day === '2026-03-31') {
      expect(run).toBeUndefined();
      await expect(page.getByText('Sem previsão arquivada')).toBeVisible({ timeout: 90_000 });
    } else {
      const issue = catalog.issues.find((r: { run_id: string }) => r.run_id === run);
      const result = await request.get(endpoint, { params: { run_id: run, trial: issue.trial_threshold != null } });
      const map = await result.json() as NationalForecast;
      const count = map.features.filter(f => f.properties.selected).length;
      await expect(page.getByText(new RegExp('^' + count + ' alertas'))).toBeVisible();
      await expect(page.locator('.maplibregl-canvas')).toBeVisible();
      if (day === '2026-11-28') await page.screenshot({ path: testInfo.outputPath('28-novembro.png') });
    }
  }
  const pausedFrame = await slider.inputValue();
  await page.getByRole('button', { name: 'Time-Lapse', exact: true }).click();
  await expect.poll(() => slider.inputValue()).not.toBe(pausedFrame);
  await page.getByRole('button', { name: 'Pausar' }).click();
  expect(archiveCalls).toHaveLength(1);
  expect(detectionCalls).toHaveLength(1);
  await page.getByRole('button', { name: 'Ao vivo', exact: true }).click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  expect(errors).toEqual([]);
});
