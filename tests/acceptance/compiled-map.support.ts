import { expect, type Page, type Response } from '@playwright/test';
import type { RiskForecastCollection } from '../../src/features/risk/api/risk-reader';
import { isolateBasemapAndTelemetry } from '../client/forecast-map.support';

export const forecastTrigger = (page: Page) => page.getByRole('button', { name: 'Controles de Risco Futuro' });
export const forecastControls = (page: Page) => page.getByRole('region', { name: 'Controles da previsão' });
export const visibleCells = (page: Page) => forecastControls(page).getByRole('combobox', { name: 'Células visíveis' });

export async function focusStudyArea(page: Page) {
  await page.getByRole('button', { name: /Focos de Incêndio/ }).click();
  await page.getByRole('button', { name: 'Centralizar no Mapa' }).click();
  await page.getByRole('button', { name: 'Mapa em Tempo Real' }).click();
}

export async function openCompiledMap(page: Page, clock: string) {
  await page.clock.setFixedTime(new Date(clock));
  const detailRequests = await isolateBasemapAndTelemetry(page, process.env.P54_SQL_OBSERVATIONS === '1');
  const assets = new Set<string>();
  page.on('request', request => {
    if (request.resourceType() === 'script') assets.add(new URL(request.url()).pathname);
  });
  await page.goto('/');
  await expect(page.locator('canvas.maplibregl-canvas')).toBeVisible();
  expect([...assets].some(path => /^\/assets\/[^/]+\.js$/.test(path))).toBe(true);
  expect([...assets].some(path => /^\/(?:src|tests|@vite)\//.test(path))).toBe(false);
  await focusStudyArea(page);
  return { detailRequests };
}

export type ReadTrace = Awaited<ReturnType<typeof describeResponse>>;

async function describeResponse(response: Response) {
  const url = new URL(response.url());
  const body = await response.body();
  const json = JSON.parse(body.toString('utf8'));
  return {
    method: response.request().method(), origin: url.origin, path: url.pathname + url.search, status: response.status(),
    contentType: response.headers()['content-type'], cache: response.headers()['cache-control'],
    bodyBytes: body.length, runId: json.metadata?.run_id ?? json.run_id ?? json.last_success?.run_id,
    horizon: json.metadata?.horizon_hours, historical: json.metadata?.historical, error: json.error?.code,
    ids: json.features?.map((cell: { id: string }) => cell.id) as string[] | undefined,
  };
}

export function recordRiskReads(page: Page) {
  const reads: Promise<ReadTrace | null>[] = [];
  page.on('response', response => {
    if (new URL(response.url()).pathname.startsWith('/api/v1/risk/')) {
      reads.push(describeResponse(response).catch(error => {
        if (response.request().failure()) return null;
        throw error;
      }));
    }
  });
  return {
    index: () => reads.length,
    since: async (index = 0) => (await Promise.all(reads.slice(index))).filter(row => row !== null),
  };
}

export function recordObservationReads(page: Page) {
  const reads: Promise<{ path: string; status: number; items: number | null }>[] = [];
  page.on('response', response => {
    const url = new URL(response.url());
    if (/^\/api\/v1\/(?:anomalies\/(?:current|last-update|satellites)|fire-events\/(?:current|[a-f0-9-]{36}))$/.test(url.pathname)) {
      reads.push(response.json().then(body => ({
        path: url.pathname + url.search, status: response.status(),
        items: Array.isArray(body) ? body.length : body.features?.length ?? body.anomalies?.length ?? null,
      })));
    }
  });
  return () => Promise.all(reads);
}

export type Pixel = { x: number; y: number };

function viewport(read: Pick<ReadTrace, 'path' | 'origin'>) {
  const bbox = new URL(read.path, read.origin).searchParams.get('bbox');
  if (!bbox) throw new Error('Expected a forecast request scoped to the visible map');
  return bbox.split(',').map(Number);
}

export async function positions(page: Page, reference: Pick<RiskForecastCollection, 'features'>, read: Pick<ReadTrace, 'path' | 'origin'>) {
  const box = (await page.locator('canvas.maplibregl-canvas').boundingBox())!;
  const [west, south, east, north] = viewport(read);
  const mercator = (lat: number) => Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360));
  return reference.features.map(({ geometry }) => {
    const ring = geometry.type === 'MultiPolygon' ? geometry.coordinates[0][0] : geometry.coordinates[0];
    const x = ring.map(point => point[0]);
    const y = ring.map(point => point[1]);
    const longitude = (Math.max(...x) + Math.min(...x)) / 2;
    const latitude = (Math.max(...y) + Math.min(...y)) / 2;
    return {
      x: Math.round(box.x + (longitude - west) / (east - west) * box.width),
      y: Math.round(box.y + (mercator(north) - mercator(latitude)) / (mercator(north) - mercator(south)) * box.height),
    };
  });
}

export async function countPaintedMarkers(page: Page, points: Pixel[]) {
  const png = (await page.screenshot({ scale: 'css' })).toString('base64');
  return page.evaluate(async ({ png, points }) => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + png;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0);
    return points.filter(({ x, y }) => {
      const { data } = context.getImageData(x - 9, y - 9, 19, 19);
      let violet = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (Math.abs(data[i] - 46) < 5 && Math.abs(data[i + 1] - 16) < 5 && Math.abs(data[i + 2] - 101) < 5) violet++;
      }
      return violet >= 12;
    }).length;
  }, { png, points });
}

export function lastPage(reads: ReadTrace[], horizon: number) {
  return reads.findLast(row => row.ids && row.horizon === horizon);
}

export async function expectStudyZoom(page: Page, trace: ReturnType<typeof recordRiskReads>, target: number, horizon: number) {
  const canvas = page.locator('canvas.maplibregl-canvas');
  await expect.poll(async () => {
    const read = lastPage(await trace.since(), horizon);
    if (!read || read.ids?.length !== 9) return null;
    const [west, , east] = viewport(read);
    if (Math.abs((east + west) / 2 - 0.0135) > 0.001) return null;
    const box = (await canvas.boundingBox())!;
    return Math.round(Math.log2(box.width * 360 / (512 * (east - west))));
  }).toBe(target);
}
