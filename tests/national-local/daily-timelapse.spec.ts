import { test, expect } from '@playwright/test';
import type { NationalForecast } from '../../src/features/risk/api/useLocalNationalForecast';
import type { Map as FireMap, GeoJSONSource } from 'maplibre-gl';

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

test('o rastro roxo acompanha o cursor, o brilho e a janela das detecções', async ({ page }) => {
  const first = Date.parse('2026-11-26T00:00:00-03:00') / 1000;
  const frames = Array.from({ length: 16 }, (_, i) => [first + i * 21600, 1, 1]);
  await page.route('**/fire-events/timeline?**', route => route.fulfill({ json: {
    start_ts: first, end_ts: first + frames.length * 21600, bucket_hours: 6, grid_deg: 0.05,
    frame_count: frames.length, total_events: 16, total_anomalies: 16, frames,
    points: frames.flatMap((_, i) => [i, -53, -9, 1, 1]),
  } }));
  await page.route('**/national-24h/timeline?**', route => route.fulfill({ json: {
    days: { '2026-11-27': 'a', '2026-11-28': 'b' },
    runs: { a: { reconstructed: true, points: [[-53, -9], [-50, -7]] },
      b: { reconstructed: true, points: [[-53, -9], [-51, -8]] } },
  } }));
  await page.goto('/');
  const toggle = page.getByRole('button', { name: 'Previsões', exact: true });
  await toggle.waitFor();
  // Capture the actual MapLibre instance in the development app without a production test hook.
  const map = await page.evaluateHandle(async () => {
    const url = performance.getEntriesByType('resource').find(r => r.name.includes('/maplibre-gl/dist/maplibre-gl.mjs'))!.name;
    const { Map } = await import(url) as typeof import('maplibre-gl');
    const probe: { current?: FireMap } = {};
    const add = Map.prototype.addLayer;
    Map.prototype.addLayer = function (...args) {
      if (args[0].id === 'fire-timeline-core') { probe.current = this; Map.prototype.addLayer = add; }
      return add.apply(this, args);
    };
    return probe;
  });
  await toggle.click();
  const slider = page.getByRole('slider', { name: /Posição na linha do tempo/ });
  const trail = page.getByTitle('Persistência do rastro de fogo');
  const ages = () => map.evaluate(async ({ current }) => {
    const source = current?.getSource<GeoJSONSource>('forecast-timeline');
    if (!source) return null;
    const data = await source.getData() as GeoJSON.FeatureCollection;
    return data.features.map(f => f.properties?.f);
  });
  await expect(slider).toHaveAttribute('max', '15');
  await slider.fill('8.5');
  await expect.poll(ages).toEqual([7, 7, 8, 8]);
  const readPaints = () => map.evaluate(({ current: m }) => {
    const properties = (prefix: string, core: string) => [
      m!.getPaintProperty(core, 'circle-opacity'), m!.getPaintProperty(core, 'circle-radius'),
      m!.getPaintProperty(prefix + '-glow', 'circle-opacity'), m!.getPaintProperty(prefix + '-glow', 'circle-blur'),
      m!.getPaintProperty(prefix + '-heatmap', 'heatmap-weight'),
    ];
    return {
      observed: properties('fire-timeline', 'fire-timeline-core'),
      forecast: properties('forecast-timeline', 'forecast-timeline-points'),
      color: m!.getPaintProperty('forecast-timeline-points', 'circle-color'),
    };
  });
  await expect.poll(async () => JSON.stringify((await readPaints()).forecast[0])).toContain('8.5');
  const paints = await readPaints();
  expect(paints.forecast).toEqual(paints.observed);
  expect(JSON.stringify(paints.color)).toContain('#a855f7');
  await slider.fill('10');
  await expect.poll(ages).toEqual([10, 10]);
  await slider.fill('12');
  await expect(page.getByText('Sem previsão arquivada no dia')).toBeVisible();
  await expect.poll(ages).toEqual([11, 11]);
  await slider.fill('14');
  await expect.poll(ages).toEqual([]);
  await trail.click(); // seven frames
  await expect.poll(ages).toEqual([11, 11]);
  await trail.click(); // one frame
  await expect.poll(ages).toEqual([]);
  await slider.fill('8');
  await expect.poll(ages).toEqual([8, 8]);
  await toggle.click();
  await expect.poll(ages).toBeNull();
  await toggle.click();
  await expect.poll(ages).toEqual([8, 8]);
});
