import { expect, type Page, type Response } from '@playwright/test';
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
