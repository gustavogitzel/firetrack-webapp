import { expect, test, type Page, type Request, type Response } from '@playwright/test';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { riskForecastPageSchema, riskRunSchema, riskStatusSchema } from '../../src/features/risk/schemas/risk.schema';
import { HOTSPOTS_MAX_HOURS } from '../../src/state/filters.atoms';
import { toggleForecast } from '../client/forecast-map.support';
import {
  countPaintedMarkers, expectStudyZoom, focusStudyArea, forecastControls, forecastTrigger, lastPage,
  openCompiledMap, positions, recordObservationReads, recordRiskReads, visibleCells, type Pixel,
} from './compiled-map.support';

const clock = '2027-03-01T00:01:00Z';
const runId = '9c58288b63809ceb6eb62e3d45798b29cf1dd63b4894c0f58a0b1ae853b7858c';
const origin = 'http://127.0.0.1:5173';
const scenario = process.env.RISK_ACCEPTANCE_SCENARIO;

async function mainAsset(page: Page) {
  const path = await page.locator('script[type=module][src^="/assets/"]').getAttribute('src');
  expect(path).toBeTruthy();
  const response = await page.request.get(path!);
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toMatch(/javascript/);
  return { path, sha256: createHash('sha256').update(await response.body()).digest('hex') };
}

async function readHotspots(page: Page, hours: 48 | 168) {
  const observedHours = Math.min(hours, HOTSPOTS_MAX_HOURS);
  const response = page.waitForResponse(res => {
    const url = new URL(res.url());
    return url.pathname === '/api/v1/anomalies/current' && url.searchParams.get('hours') === String(observedHours);
  }, { timeout: 15_000 });
  await page.getByRole('button', { name: 'Focos', exact: true }).click();
  await page.getByRole('button', { name: hours === 48 ? '48h' : '7 dias', exact: true }).click();
  if (hours > observedHours) {
    await expect(page.getByText('Focos individuais limitados às últimas ' + observedHours + 'h')).toBeVisible();
  }
  const hotspots = await response;
  expect(hotspots.status()).toBe(200);
  const { features } = await hotspots.json();
  expect(features).toHaveLength(1);
  expect(features[0].properties).toMatchObject({ satellite: 'VIIRS', source: 'NASA_FIRMS', fire_event_id: '550e8400-e29b-41d4-a716-446655440000' });
}

async function smokeForecast(page: Page) {
  const statusResponse = await page.request.get('/api/v1/risk/status');
  expect(statusResponse.status()).toBe(200);
  const status = riskStatusSchema.parse(await statusResponse.json());
  expect(status).toMatchObject({ available: true, deployment_scope: 'SYNTHETIC-native-nine-cell-study', last_success: { run_id: runId } });
  const runResponse = await page.request.get('/api/v1/risk/runs/' + runId);
  expect(runResponse.status()).toBe(200);
  const run = riskRunSchema.parse(await runResponse.json());
  expect(run).toMatchObject({ run_id: runId, eligible_for_current: true, deployment_scope: status.deployment_scope });

  const reads = recordRiskReads(page);
  const responses: Response[] = [];
  page.on('response', response => {
    if (new URL(response.url()).pathname === '/api/v1/risk/forecasts') responses.push(response);
  });
  await toggleForecast(page);
  await expectStudyZoom(page, reads, 10, 24);
  await page.locator('canvas.maplibregl-canvas').press('Shift+Equal');
  let points: Pixel[] = [];
  const horizons = [];
  for (const hours of [24, 48, 168] as const) {
    await forecastTrigger(page).click();
    if (hours !== 24) await forecastControls(page).getByRole('slider').press('ArrowRight');
    await expectStudyZoom(page, reads, 12, hours);
    const read = lastPage(await reads.since(), hours)!;
    const response = responses.findLast(res => res.url() === read.origin + read.path)!;
    const collection = riskForecastPageSchema.parse(await response.json());
    const { metadata, features } = collection;
    const model = run.provenance.models.find(row => row.horizon_hours === hours)!;
    expect(metadata).toMatchObject({ run_id: runId, grid_version: run.grid_version, deployment_scope: run.deployment_scope,
      historical: false, horizon_hours: hours, publication: { is_current: true, withdrawn: false } });
    expect(features.every(({ properties }) => properties.model_version === model.model_version
      && properties.release_revision === model.release_revision)).toBe(true);
    expect(read).toMatchObject({ origin, status: 200, cache: 'no-store', contentType: 'application/geo+json' });
    const ids = features.map(cell => cell.id);
    expect(new Set(ids).size).toBe(9);
    await expect.poll(() => visibleCells(page).locator('option').evaluateAll(options =>
      options.map(option => (option as HTMLOptionElement).value).filter(Boolean))).toEqual(ids);
    await expect(forecastControls(page).locator('time[datetime="' + metadata.valid_to + '"]')).toBeVisible();
    await forecastTrigger(page).click();
    points = await positions(page, collection, read);
    await expect.poll(() => countPaintedMarkers(page, points)).toBe(9);
    horizons.push({ hours, modelVersion: model.model_version, releaseRevision: model.release_revision,
      validTo: metadata.valid_to, cellIds: ids, paintedMarkers: 9 });
  }
  await readHotspots(page, 48);
  await expect.poll(() => countPaintedMarkers(page, points)).toBe(9);
  await forecastTrigger(page).click();
  const last = horizons[horizons.length - 1];
  await visibleCells(page).selectOption(last.cellIds[4]);
  await forecastControls(page).getByRole('button', { name: 'Ver célula' }).click();
  const detail = page.getByRole('dialog', { name: 'Previsão da célula' });
  await expect(detail).toContainText(last.modelVersion);
  await toggleForecast(page);
  await expect(detail).toHaveCount(0);
  await expect(forecastTrigger(page)).toHaveCount(0);
  await expect.poll(() => countPaintedMarkers(page, points)).toBe(0);
  return { runId, scope: run.deployment_scope, eligibleForCurrent: run.eligible_for_current, gridVersion: run.grid_version,
    horizons, paintedMarkersAfterDisable: 0, selectionCleared: true };
}

test('technical activation, shutdown or restoration of the compiled map', async ({ page }, info) => {
  test.skip(!['operational-enabled', 'operational-disabled', 'operational-rollback'].includes(scenario ?? ''), 'Requires an operational rehearsal');
  expect(process.env.P54_SQL_OBSERVATIONS, 'An SQL observation fixture is required').toBe('1');
  const observations = recordObservationReads(page);
  const riskRequests: Request[] = [];
  let documents = 0;
  page.on('request', request => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) documents++;
    if (new URL(request.url()).pathname.startsWith('/api/v1/risk/')) riskRequests.push(request);
  });
  await openCompiledMap(page, clock);
  expect(riskRequests).toHaveLength(0);
  const initialAsset = await mainAsset(page);
  let finalAsset = initialAsset;
  let forecast;
  if (scenario === 'operational-enabled') {
    forecast = await smokeForecast(page);
  } else if (scenario === 'operational-rollback') {
    const signals = process.env.P54_ROLLBACK_DIR;
    if (!signals) throw new Error('A rollback coordination directory is required');
    await toggleForecast(page);
    await forecastTrigger(page).click();
    await expect(visibleCells(page).locator('option')).toHaveCount(10);
    expect(riskRequests.length).toBeGreaterThan(0);
    expect(existsSync(join(signals, 'switch.ready'))).toBe(false);
    await writeFile(join(signals, 'switch.request'), 'rollback\n', { flag: 'wx' });
    await expect.poll(() => existsSync(join(signals, 'switch.ready')), { timeout: 45_000 }).toBe(true);
    await expect(forecastTrigger(page)).toBeVisible();
    await expect(visibleCells(page).locator('option')).toHaveCount(10);
    expect(documents).toBe(1);
  }
  const requestsBeforeOffCheck = riskRequests.length;
  if (scenario === 'operational-rollback') {
    await page.reload();
    finalAsset = await mainAsset(page);
    expect(finalAsset.sha256).not.toBe(initialAsset.sha256);
    await focusStudyArea(page);
  }
  if (scenario !== 'operational-enabled') {
    await page.getByRole('button', { name: 'Camadas & Satélites' }).click();
    await expect(page.getByRole('heading', { name: 'Camadas & Sensores' })).toBeVisible();
    await expect(page.getByRole('switch', { name: 'Risco Futuro' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Mapa em Tempo Real' }).click();
  }
  await expect(forecastTrigger(page)).toHaveCount(0);
  await page.locator('canvas.maplibregl-canvas').press('Shift+Equal');
  await readHotspots(page, scenario === 'operational-enabled' ? 168 : 48);
  const newRiskRequests = riskRequests.length - requestsBeforeOffCheck;
  expect(newRiskRequests).toBe(0);
  const requests = await Promise.all(riskRequests.map(async request => {
    const url = new URL(request.url());
    const headers = await request.allHeaders();
    expect(url.origin).toBe(origin);
    expect(request.method()).toBe('GET');
    expect(headers.authorization).toBeUndefined();
    expect(headers.cookie).toBeUndefined();
    return { method: request.method(), path: url.pathname + url.search };
  }));
  const telemetry = await observations();
  expect(telemetry.some(row => row.path.startsWith('/api/v1/fire-events/current') && row.status === 200 && row.items === 1)).toBe(true);
  expect(documents).toBe(scenario === 'operational-rollback' ? 2 : 1);
  const path = info.outputPath('operational-smoke.json');
  await writeFile(path, JSON.stringify({ scenario, clock, origin, initialAsset, finalAsset, documentsLoaded: documents,
    restoredAfterReload: scenario === 'operational-rollback', browser: page.context().browser()?.version(),
    forecast, requests, newRiskRequestsWhileOff: newRiskRequests, observations: telemetry }, null, 2) + '\n');
  await info.attach('operational-smoke', { path, contentType: 'application/json' });
});
