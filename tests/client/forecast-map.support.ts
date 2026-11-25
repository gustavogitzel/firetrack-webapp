import { expect, type Page } from '@playwright/test';
import current from '../fixtures/risk/forecasts-24.json' with { type: 'json' };

export const middleCell = current.features[4];
const corners = middleCell.geometry.coordinates[0][0];
const center: [number, number] = [
  (corners[0][0] + corners[2][0]) / 2,
  (corners[0][1] + corners[2][1]) / 2,
];
const eventId = '550e8400-e29b-41d4-a716-446655440000';
const when = current.metadata.risk_issued_at;
const event = {
  id: eventId, status: 'active', municipality: 'Município de ensaio', state: 'RR',
  centroid: { longitude: center[0], latitude: center[1] },
  first_detected_at: when, last_detected_at: when, anomaly_count: 1, max_frp: 15, total_frp: 15,
  satellites: ['VIIRS'],
};
const hotspot = {
  type: 'Feature', geometry: { type: 'Point', coordinates: center },
  properties: {
    id: 1, satellite: 'VIIRS', detected_at: when, source: 'NASA_FIRMS', confidence: 'high',
    frp: 15, municipality: event.municipality, state: event.state, fire_event_id: eventId,
  },
};

export async function isolateBasemapAndTelemetry(page: Page, sqlObservations = false) {
  const detailRequests: string[] = [];
  await page.context().route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.hostname === 'basemaps.cartocdn.com' && url.pathname.endsWith('/style.json')) {
      return route.fulfill({ json: {
        version: 8,
        sources: {},
        layers: [{ id: 'test-background', type: 'background', paint: { 'background-color': '#15212a' } }],
      } });
    }
    if (url.hostname === 'server.arcgisonline.com' || url.hostname === 'tile.opentopomap.org') {
      return route.fulfill({
        contentType: 'image/png',
        body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGMQVdQCAACvAGHK9L/4AAAAAElFTkSuQmCC', 'base64'),
      });
    }
    if (url.hostname !== '127.0.0.1') return route.abort();
    if (!url.pathname.startsWith('/api/v1/') || url.pathname.startsWith('/api/v1/risk/')) return route.continue();
    if (sqlObservations && /^\/api\/v1\/(?:anomalies|fire-events)\//.test(url.pathname)) {
      if (url.pathname.startsWith('/api/v1/fire-events/') && !url.pathname.endsWith('/current')) detailRequests.push(url.pathname);
      return route.continue();
    }
    if (url.pathname === '/api/v1/fire-events/current') return route.fulfill({ json: [event] });
    if (url.pathname === '/api/v1/anomalies/current') return route.fulfill({ json: { type: 'FeatureCollection', features: [hotspot] } });
    if (url.pathname === '/api/v1/anomalies/last-update') return route.fulfill({ json: { last_updated_at: when, sources: [] } });
    if (url.pathname.startsWith('/api/v1/fire-events/')) {
      detailRequests.push(url.pathname);
      return route.fulfill({ json: { ...event, anomalies: [] } });
    }
    return route.fulfill({ json: [] });
  });
  return detailRequests;
}

export async function openFixtureMap(page: Page) {
  await page.goto('/tests/client/map-probe.html');
  await expect.poll(() => page.evaluate(async () => {
    const { getMap } = await import('/tests/client/map-probe.tsx');
    return Boolean(getMap()?.getLayer('unclustered-fire-point'));
  })).toBe(true);
  await moveCamera(page, center, 14);
}

export async function moveCamera(page: Page, center: [number, number], zoom: number) {
  await page.evaluate(async ({ center, zoom }) => {
    const { getMap } = await import('/tests/client/map-probe.tsx');
    getMap().jumpTo({ center, zoom });
  }, { center, zoom });
}

export async function toggleForecast(page: Page) {
  await page.getByRole('button', { name: 'Camadas & Satélites' }).click();
  await page.locator('label').filter({ has: page.getByRole('switch', { name: 'Risco Futuro' }) }).click();
  await page.getByRole('button', { name: 'Mapa em Tempo Real' }).click();
}

export async function mapSources(page: Page) {
  return page.evaluate(async () => {
    const { getMap } = await import('/tests/client/map-probe.tsx');
    const map = getMap();
    const grid = map.getSource('forecast-grid');
    const points = map.getSource('forecast-points');
    return {
      grid: grid ? (await grid.getData()).features : [],
      points: points ? (await points.getData()).features : [],
    };
  });
}

export async function middleCellPixel(page: Page, observation: 'unclustered-fire-point' | 'hotspot-point') {
  await expect.poll(async () => page.evaluate(async ({ id, observation }) => {
    const { getMap } = await import('/tests/client/map-probe.tsx');
    const map = getMap();
    if (!map.getLayer('forecast-point') || !map.getLayer(observation)) return [];
    const source = await map.getSource('forecast-points').getData();
    const cell = source.features.find(feature => feature.properties.cell_id === id);
    if (!cell) return [];
    return map.queryRenderedFeatures(map.project(cell.geometry.coordinates), { layers: ['forecast-point', observation] })
      .map(feature => feature.layer.id);
  }, { id: middleCell.id, observation })).toEqual(expect.arrayContaining(['forecast-point', observation]));
  return page.evaluate(async id => {
    const { getMap } = await import('/tests/client/map-probe.tsx');
    const map = getMap();
    const source = await map.getSource('forecast-points').getData();
    const position = source.features.find(feature => feature.properties.cell_id === id).geometry.coordinates;
    const pixel = map.project(position);
    const rect = map.getCanvas().getBoundingClientRect();
    return { x: rect.left + pixel.x, y: rect.top + pixel.y };
  }, middleCell.id);
}

export async function clickMiddleCell(page: Page, observation: 'unclustered-fire-point' | 'hotspot-point') {
  const cursor = await middleCellPixel(page, observation);
  await page.mouse.click(cursor.x, cursor.y);
}
