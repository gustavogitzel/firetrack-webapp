import { expect, test, type Page } from '@playwright/test';
import current from '../fixtures/risk/forecasts-24.json' with { type: 'json' };
import status from '../fixtures/risk/status-current.json' with { type: 'json' };
import withdrawn from '../fixtures/risk/status-unavailable.json' with { type: 'json' };
import failure from '../fixtures/risk/forecasts-unavailable.json' with { type: 'json' };
import { clickMiddleCell, isolateBasemapAndTelemetry, mapSources, middleCell, moveCamera, openFixtureMap, toggleForecast } from './forecast-map.support';

test.use({ viewport: { width: 1440, height: 900 } });
test.describe.configure({ timeout: 60_000 });

async function installForecasts(page: Page) {
  const bboxes: string[] = [];
  let available = true;
  await page.route('**/api/v1/risk/**', route => {
    const url = new URL(route.request().url());
    const forecasts = url.pathname.endsWith('/forecasts');
    const bbox = url.searchParams.get('bbox')!;
    if (forecasts) bboxes.push(bbox);
    let body: unknown = available ? status : withdrawn;
    if (forecasts && !available) body = failure;
    if (forecasts && available) {
      const [west, south, east, north] = bbox.split(',').map(Number);
      const cells = current.features.filter(feature => {
        const ring = feature.geometry.coordinates[0][0];
        const lng = ring.map(([x]) => x);
        const lat = ring.map(([, y]) => y);
        return Math.max(...lng) >= west && Math.min(...lng) <= east && Math.max(...lat) >= south && Math.min(...lat) <= north;
      });
      body = { ...current, features: cells, metadata: {
        ...current.metadata, pagination: { ...current.metadata.pagination, returned: cells.length },
      } };
    }
    return route.fulfill({
      status: forecasts && !available ? 503 : 200,
      contentType: forecasts && available ? 'application/geo+json' : 'application/json',
      headers: { 'Cache-Control': 'no-store' },
      body: JSON.stringify(body),
    });
  });
  return { bboxes, withdraw: () => { available = false; } };
}

test('forecast cells coexist with events and hotspots through selection, basemap change, zoom and pan', async ({ page }, testInfo) => {
  await page.clock.setFixedTime(new Date('2027-03-01T00:01:00Z'));
  const details = await isolateBasemapAndTelemetry(page);
  const api = await installForecasts(page);
  await openFixtureMap(page);
  expect(api.bboxes).toEqual([]);
  await toggleForecast(page);
  await expect.poll(async () => (await mapSources(page)).points.length).toBe(9);
  const sources = await mapSources(page);
  expect(sources.grid.map(feature => feature.geometry)).toEqual(current.features.map(feature => feature.geometry));
  expect(sources.points.map(feature => feature.properties.cell_id)).toEqual(current.features.map(feature => feature.id));
  await clickMiddleCell(page, 'unclustered-fire-point');
  const popup = page.getByRole('dialog', { name: 'Previsão da célula' });
  await expect(popup).toContainText(middleCell.id);
  await expect(popup).toContainText(/risco crítico/i);
  expect(details).toEqual([]);
  await expect.poll(() => page.evaluate(async () => {
    const map = (await import('/tests/client/map-probe.tsx')).getMap();
    return map.queryRenderedFeatures({ layers: ['forecast-grid-selection'] }).map(feature => feature.properties.cell_id);
  })).toEqual(expect.arrayContaining([middleCell.id]));
  await testInfo.attach('Grade e célula selecionada', { body: await page.screenshot(), contentType: 'image/png' });
  await popup.getByRole('button', { name: /Fechar/ }).click();
  await expect(popup).toHaveCount(0);
  await page.getByRole('button', { name: 'Focos', exact: true }).click();
  await page.getByRole('button', { name: 'Camadas & Satélites' }).click();
  await page.getByText('Mapa de Risco por Região / Estado').locator('../..').getByRole('button').click();
  await page.getByRole('button', { name: /Satélite & Imagem Espacial/ }).click();
  await page.getByRole('button', { name: 'Mapa em Tempo Real' }).click();
  await expect.poll(() => page.evaluate(async () => {
    const map = (await import('/tests/client/map-probe.tsx')).getMap();
    return Boolean(map.getLayer('esri-satellite-layer') && map.isSourceLoaded('esri-satellite')
      && map.getLayer('forecast-grid-fill') && map.getLayer('state-risk-fill') && map.getLayer('hotspot-point'));
  })).toBe(true);
  await clickMiddleCell(page, 'hotspot-point');
  await expect(popup).toContainText(middleCell.id);
  expect(details).toEqual([]);
  const priorBbox = api.bboxes.at(-1);
  await moveCamera(page, [0.012, 0.012], 15);
  await expect.poll(() => api.bboxes.at(-1)).not.toEqual(priorBbox);
  await moveCamera(page, [-60, -8], 10);
  await expect(page.getByText('Sem células previstas neste recorte.', { exact: false })).toBeVisible();
  await expect(popup).toHaveCount(0);
  await expect.poll(async () => (await mapSources(page)).points.length).toBe(0);
  await toggleForecast(page);
  const reads = api.bboxes.length;
  await moveCamera(page, [0.0135, 0.0135], 18);
  await expect.poll(() => page.evaluate(async () => {
    const map = (await import('/tests/client/map-probe.tsx')).getMap();
    return [Boolean(map.getSource('forecast-grid')), Boolean(map.getSource('state-risk-polygons'))];
  })).toEqual([false, true]);
  expect(api.bboxes).toHaveLength(reads);
  const expected = await page.evaluate(async () => {
    const bounds = (await import('/tests/client/map-probe.tsx')).getMap().getBounds();
    return [bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()].join(',');
  });
  await toggleForecast(page);
  await expect.poll(async () => (await mapSources(page)).points.map(feature => feature.properties.cell_id)).toEqual([middleCell.id]);
  expect(api.bboxes.slice(reads)).toEqual([expected]);
  await expect(popup).toHaveCount(0);
});

test('withdrawal clears the selected forecast and leaves the observed event on the map', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2027-03-01T00:01:00Z'));
  await isolateBasemapAndTelemetry(page);
  const api = await installForecasts(page);
  await openFixtureMap(page);
  await toggleForecast(page);
  await clickMiddleCell(page, 'unclustered-fire-point');
  await expect(page.getByRole('dialog', { name: 'Previsão da célula' })).toBeVisible();
  api.withdraw();
  await page.evaluate(async () => (await import('/tests/client/map-probe.tsx')).refreshRisk());
  await expect(page.getByText(/Previsão indisponível/i)).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Previsão da célula' })).toHaveCount(0);
  await expect.poll(() => page.evaluate(async () => {
    const map = (await import('/tests/client/map-probe.tsx')).getMap();
    return [Boolean(map.getSource('forecast-grid')), Boolean(map.getSource('forecast-points')), Boolean(map.getLayer('unclustered-fire-point'))];
  })).toEqual([false, false, true]);
});

test('expiration removes a selected cell from the open map at the publication deadline', async ({ page }) => {
  await page.clock.install({ time: new Date('2027-03-01T23:58:00Z') });
  await isolateBasemapAndTelemetry(page);
  await installForecasts(page);
  await openFixtureMap(page);
  await toggleForecast(page);
  await clickMiddleCell(page, 'unclustered-fire-point');
  await expect(page.getByRole('dialog', { name: 'Previsão da célula' })).toBeVisible();
  await page.clock.fastForward('02:01');
  await expect(page.getByRole('dialog', { name: 'Previsão da célula' })).toHaveCount(0);
  await expect(page.getByText(/Previsão indisponível/i)).toBeVisible();
  await expect.poll(async () => (await mapSources(page)).points.length).toBe(0);
});
