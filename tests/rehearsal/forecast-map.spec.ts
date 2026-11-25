import { expect, test } from '@playwright/test';
import { isolateBasemapAndTelemetry, mapSources, openFixtureMap, toggleForecast } from '../client/forecast-map.support';

test.use({ baseURL: 'http://127.0.0.1:5173', viewport: { width: 1440, height: 900 }, channel: process.env.PLAYWRIGHT_CHANNEL });

test('renders the SQL forecast on the map only when the restored publication is available', async ({ page }, testInfo) => {
  const response = await page.request.get('/api/v1/risk/status');
  expect(response.ok()).toBe(true);
  const status = await response.json();
  await page.clock.setFixedTime(new Date(status.available ? '2027-03-01T00:01:00Z' : '2027-03-03T12:01:00Z'));
  const details = await isolateBasemapAndTelemetry(page);
  await openFixtureMap(page);
  await toggleForecast(page);
  if (!status.available) {
    expect(status.reason).toBe('release_withdrawn');
    await expect(page.getByText('Previsão indisponível.')).toBeVisible();
    expect(await mapSources(page)).toEqual({ grid: [], points: [] });
    return;
  }

  const reference = await (await page.request.get('/api/v1/risk/forecasts?horizon_hours=24')).json();
  expect(reference.features).toHaveLength(9);
  await expect.poll(async () => (await mapSources(page)).points.length).toBe(9);
  const { grid, points } = await mapSources(page);
  expect(grid.map(feature => feature.geometry)).toEqual(reference.features.map(cell => cell.geometry));
  expect(points.map(feature => feature.properties.cell_id)).toEqual(reference.features.map(cell => cell.id));
  const point = points[4];
  expect(point.properties.run_id).toBe(status.last_success.run_id);
  const pointLocation = () => page.evaluate(async ({ coordinates, id }) => {
    const { getMap } = await import('/tests/client/map-probe.tsx');
    const map = getMap();
    const position = map.project(coordinates);
    if (!map.queryRenderedFeatures(position, { layers: ['forecast-point'] }).some(feature => feature.properties.cell_id === id)) return null;
    const rect = map.getCanvas().getBoundingClientRect();
    return { x: rect.left + position.x, y: rect.top + position.y };
  }, { coordinates: point.geometry.coordinates, id: point.properties.cell_id });
  await expect.poll(pointLocation).not.toBeNull();
  const pixel = (await pointLocation())!;
  await page.mouse.click(pixel.x, pixel.y);
  await expect(page.getByRole('dialog', { name: 'Previsão da célula' })).toContainText(point.properties.cell_id);
  expect(details).toHaveLength(0);
  const screenshot = testInfo.outputPath('grade-sql.png');
  await page.screenshot({ path: screenshot });
  await testInfo.attach('grade-sql', { path: screenshot, contentType: 'image/png' });
});
