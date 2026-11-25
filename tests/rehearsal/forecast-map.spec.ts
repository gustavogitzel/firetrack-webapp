import { expect, test } from '@playwright/test';
import { isolateBasemapAndTelemetry, mapSources, openFixtureMap, toggleForecast } from '../client/forecast-map.support';

test.use({ baseURL: 'http://127.0.0.1:5173', viewport: { width: 1440, height: 900 }, timezoneId: 'America/Sao_Paulo', channel: process.env.PLAYWRIGHT_CHANNEL });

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

test('the timeline and cell detail match the SQL publication in every horizon', async ({ page }, testInfo) => {
  const status = await (await page.request.get('/api/v1/risk/status')).json();
  const runId = status.last_success.run_id;
  await page.clock.setFixedTime(new Date(status.available ? '2027-03-01T00:01:00Z' : '2027-03-03T12:01:00Z'));
  const observedDetails = await isolateBasemapAndTelemetry(page);
  const reads: URL[] = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname === '/api/v1/risk/forecasts') reads.push(url);
  });
  await openFixtureMap(page);
  await toggleForecast(page);
  const trigger = page.getByRole('button', { name: 'Controles de Risco Futuro' });
  await trigger.click();
  const controls = page.getByRole('region', { name: 'Controles da previsão' });
  const slider = controls.getByRole('slider', { name: 'Horizonte da previsão' });
  if (!status.available) {
    await expect(page.getByText(/A publicação foi retirada/)).toBeVisible();
    expect(await mapSources(page)).toEqual({ grid: [], points: [] });
    await controls.getByText('Consultar histórico', { exact: true }).click();
    await expect(controls.getByRole('textbox', { name: 'Identificador da emissão' })).toHaveValue(runId);
    expect(reads.every(url => !url.searchParams.has('run_id'))).toBe(true);
    await controls.getByRole('button', { name: 'Abrir histórico' }).click();
  }
  for (const horizon of [24, 48, 168]) {
    if (horizon !== 24) await slider.press('ArrowRight');
    const params = new URLSearchParams({ horizon_hours: String(horizon) });
    if (!status.available) params.set('run_id', runId);
    const response = await page.request.get('/api/v1/risk/forecasts?' + params);
    expect(response.ok()).toBe(true);
    const reference = await response.json();
    expect(reference.metadata.historical).toBe(!status.available);
    await expect.poll(async () => (await mapSources(page)).points.map(point => [
      point.properties.cell_id, point.properties.horizon_hours, point.properties.run_id,
    ])).toEqual(reference.features.map((cell: { id: string }) => [cell.id, horizon, runId]));
    await expect(controls.locator('time[datetime="' + reference.metadata.valid_to + '"]')).toBeVisible();
    if (horizon === 168) {
      const sample = reference.features[4];
      const screenshot = testInfo.outputPath('horizontes-sql.png');
      await page.screenshot({ path: screenshot });
      await testInfo.attach('horizontes-sql', { path: screenshot, contentType: 'image/png' });
      await controls.getByLabel('Células visíveis').selectOption(sample.id);
      await controls.getByRole('button', { name: 'Ver célula' }).click();
      const detail = page.getByRole('dialog', { name: 'Previsão da célula' });
      await expect(detail).toContainText(sample.properties.model_version);
      await expect(detail).toContainText(sample.id);
      await expect(detail.getByRole('button', { name: 'Fechar previsão' })).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(trigger).toBeFocused();
    }
  }
  expect(observedDetails).toEqual([]);
  if (!status.available) {
    expect(reads.filter(url => url.searchParams.has('run_id')).map(url => url.searchParams.get('run_id'))).toEqual([runId, runId, runId]);
    await trigger.click();
    await controls.getByRole('button', { name: 'Voltar à previsão atual' }).click();
    await expect(page.getByText(/A publicação foi retirada/)).toBeVisible();
    await expect.poll(async () => (await mapSources(page)).points.length).toBe(0);
  }
});
