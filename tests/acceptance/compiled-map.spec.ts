import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import type { RiskForecastCollection } from '../../src/features/risk/api/risk-reader';
import { toggleForecast } from '../client/forecast-map.support';
import {
  focusStudyArea, forecastControls, forecastTrigger, openCompiledMap, recordObservationReads, recordRiskReads, visibleCells, type ReadTrace,
} from './compiled-map.support';

const scenarios = {
  available: { runId: '9c58288b63809ceb6eb62e3d45798b29cf1dd63b4894c0f58a0b1ae853b7858c', clock: '2027-03-01T00:01:00Z' },
  withdrawn: { runId: '8852848fe0afd86a30d212bf0ea5c3494a6c7255d309a3e85fa45bd739ef8875', clock: '2027-03-03T12:01:00Z' },
};
type Trace = ReturnType<typeof recordRiskReads>;
type Pixel = { x: number; y: number };

async function setControls(page: Page, open: boolean) {
  const trigger = forecastTrigger(page);
  if (await trigger.getAttribute('aria-expanded') !== String(open)) await trigger.click();
}

async function expectList(page: Page, reference: RiskForecastCollection) {
  await expect.poll(() => visibleCells(page).locator('option').evaluateAll(options =>
    options.map(option => (option as HTMLOptionElement).value).filter(Boolean)),
  ).toEqual(reference.features.map(cell => cell.id));
  await expect(forecastControls(page).locator('time[datetime="' + reference.metadata.valid_to + '"]')).toBeVisible();
}

function viewport(read: ReadTrace) {
  const bbox = new URL(read.path, read.origin).searchParams.get('bbox');
  if (!bbox) throw new Error('Expected a forecast request scoped to the visible map');
  return bbox.split(',').map(Number);
}

function lastPage(reads: ReadTrace[], horizon: number) {
  return reads.findLast(row => row.ids && row.horizon === horizon);
}

async function expectStudyZoom(page: Page, trace: Trace, target: number, horizon: number) {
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

async function positions(page: Page, reference: RiskForecastCollection, read: ReadTrace) {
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

async function countPaintedMarkers(page: Page, points: Pixel[]) {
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

async function capture(page: Page, info: TestInfo, name: string) {
  const path = info.outputPath(name + '.png');
  await page.screenshot({ path, scale: 'css' });
  await info.attach(name, { path, contentType: 'image/png' });
}

async function journey(page: Page, info: TestInfo, mobile: boolean) {
  const scenario = process.env.RISK_ACCEPTANCE_SCENARIO;
  if (scenario !== 'available' && scenario !== 'withdrawn') throw new Error('Use RISK_ACCEPTANCE_SCENARIO=available or withdrawn');
  const historical = scenario === 'withdrawn';
  const { runId, clock } = scenarios[scenario];
  const status = await (await page.request.get('/api/v1/risk/status')).json();
  expect(status.available).toBe(!historical);
  expect(status.last_success.run_id).toBe(runId);
  const reads = recordRiskReads(page);
  const observations = recordObservationReads(page);
  const sqlObservations = process.env.P54_SQL_OBSERVATIONS === '1';
  const { detailRequests } = await openCompiledMap(page, clock);
  expect(await reads.since()).toEqual([]);
  const metrics: { action: string; elapsedMs: number; pages: number; forecastBodyBytes: number; paintedMarkers: number }[] = [];
  async function measure(action: string, started: number, index: number, paintedMarkers: number) {
    const elapsedMs = Math.round(performance.now() - started);
    const pages = (await reads.since(index)).filter(read => read.ids);
    metrics.push({ action, elapsedMs, pages: pages.length, forecastBodyBytes: pages.reduce((n, read) => n + read.bodyBytes, 0), paintedMarkers });
  }
  const canvas = page.locator('canvas.maplibregl-canvas');
  await toggleForecast(page);
  await expect(page.getByText('Ensaio com dados sintéticos')).toBeVisible();
  await setControls(page, true);
  if (historical) {
    await expect(page.getByText(/A publicação foi retirada/)).toBeVisible();
    await expect(visibleCells(page)).toBeDisabled();
    expect((await reads.since()).some(read => read.error === 'release_withdrawn' && read.status === 503)).toBe(true);
    await capture(page, info, 'publicacao-retirada');
    await forecastControls(page).getByText('Consultar histórico', { exact: true }).click();
    await expect(forecastControls(page).getByRole('textbox', { name: 'Identificador da emissão' })).toHaveValue(runId);
    expect((await reads.since()).some(read => read.path.includes('run_id='))).toBe(false);
    await forecastControls(page).getByRole('button', { name: 'Abrir histórico' }).click();
  }
  await expectStudyZoom(page, reads, 10, 24);
  await setControls(page, false);
  const zoomIndex = reads.index();
  const zoomStart = performance.now();
  await canvas.press('Shift+Equal');
  await expectStudyZoom(page, reads, 12, 24);
  let studyPoints: Pixel[] = [];
  for (const horizon of [24, 48, 168] as const) {
    const params = new URLSearchParams({ horizon_hours: String(horizon) });
    if (historical) params.set('run_id', runId);
    const response = await page.request.get('/api/v1/risk/forecasts?' + params);
    expect(response.ok()).toBe(true);
    const reference: RiskForecastCollection = await response.json();
    expect(reference.metadata).toMatchObject({ run_id: runId, historical, horizon_hours: horizon });
    expect(new Set(reference.features.map(cell => cell.id)).size).toBe(9);
    await setControls(page, true);
    const index = horizon === 24 ? zoomIndex : reads.index();
    const started = horizon === 24 ? zoomStart : performance.now();
    if (horizon !== 24) {
      const slider = forecastControls(page).getByRole('slider', { name: 'Horizonte da previsão' });
      if (mobile) {
        await slider.scrollIntoViewIfNeeded();
        const box = (await slider.boundingBox())!;
        await page.touchscreen.tap(box.x + box.width * (horizon === 48 ? 0.5 : 0.95), box.y + box.height / 2);
      } else {
        await slider.press('ArrowRight');
      }
    }
    await expectList(page, reference);
    const read = lastPage(await reads.since(index), horizon)!;
    expect(read).toMatchObject({ runId, historical, ids: reference.features.map(cell => cell.id) });
    await setControls(page, false);
    const points = await positions(page, reference, read);
    await expect.poll(() => countPaintedMarkers(page, points)).toBe(9);
    await measure(horizon === 24 ? 'zoom-24h' : 'horizon-' + horizon, started, index, 9);
    if (horizon === 168) {
      studyPoints = points;
      const middle = points[4];
      if (mobile) await page.touchscreen.tap(middle.x, middle.y);
      else await page.mouse.click(middle.x, middle.y);
      const detail = page.getByRole('dialog', { name: 'Previsão da célula' });
      await expect(detail).toContainText(reference.features[4].id);
      await expect(detail).toContainText(reference.features[4].properties.model_version);
      if (historical) await expect(detail).toContainText(/histórico/i);
      const license = detail.getByRole('link', { name: 'CC BY 4.0' });
      await expect(license).toHaveAttribute('href', reference.metadata.attribution.license_url);
      if (mobile) {
        await license.scrollIntoViewIfNeeded();
        await expect.poll(() => license.evaluate(link => {
          const box = link.getBoundingClientRect();
          return link.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
        })).toBe(true);
      }
      await capture(page, info, 'celula-sete-dias');
      await detail.getByRole('button', { name: 'Fechar previsão' }).click();
      await setControls(page, true);
      await capture(page, info, 'legenda-sete-dias');
      await setControls(page, false);
    }
  }
  if (!mobile) {
    const box = (await canvas.boundingBox())!;
    const before = reads.index();
    const started = performance.now();
    await page.mouse.move(box.x + box.width * 0.85, box.y + box.height * 0.5);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.10, box.y + box.height * 0.5, { steps: 15 });
    await page.mouse.up();
    await expect(page.getByText('Sem células previstas neste recorte.')).toBeVisible();
    expect(lastPage(await reads.since(before), 168)?.ids).toEqual([]);
    await expect.poll(() => countPaintedMarkers(page, studyPoints)).toBe(0);
    await measure('pan-empty', started, before, 0);
    const returnStart = performance.now();
    const returnIndex = reads.index();
    await focusStudyArea(page);
    await expectStudyZoom(page, reads, 10, 168);
    await canvas.press('Shift+Equal');
    await expectStudyZoom(page, reads, 12, 168);
    await expect.poll(() => countPaintedMarkers(page, studyPoints)).toBe(9);
    await measure('return-and-zoom', returnStart, returnIndex, 9);
    await page.getByRole('button', { name: 'Camadas & Satélites' }).click();
    await page.getByRole('button', { name: /Satélite & Imagem Espacial/ }).click();
    await page.getByRole('button', { name: 'Mapa em Tempo Real' }).click();
    await page.getByRole('button', { name: 'Focos', exact: true }).click();
    const anomalies = page.waitForResponse(res => res.url().includes('/api/v1/anomalies/current?') && new URL(res.url()).searchParams.get('hours') === '48');
    await page.getByRole('button', { name: '48h', exact: true }).click();
    expect((await anomalies).ok()).toBe(true);
    await expect.poll(() => countPaintedMarkers(page, studyPoints)).toBe(9);
    const middle = studyPoints[4];
    await page.mouse.click(middle.x, middle.y);
    await expect(page.getByRole('dialog', { name: 'Previsão da célula' })).toContainText('7 dias');
    await page.getByRole('button', { name: 'Fechar previsão' }).click();
    await toggleForecast(page);
    await expect(forecastTrigger(page)).toHaveCount(0);
    await expect.poll(() => countPaintedMarkers(page, studyPoints)).toBe(0);
    await page.mouse.click(middle.x, middle.y);
    await expect(page.locator('.maplibregl-popup')).toContainText('VIIRS');
  }
  expect(detailRequests).toEqual([]);
  if (!mobile && sqlObservations) {
    const eventRequest = page.waitForResponse(response => /^\/api\/v1\/fire-events\/[a-f0-9-]{36}$/.test(new URL(response.url()).pathname));
    await page.getByRole('button', { name: 'Ver evento de incêndio' }).click();
    const event = await eventRequest;
    expect(event.status()).toBe(200);
    const body = await event.json();
    expect(body.anomalies).toHaveLength(1);
    expect(body.anomalies[0].satellite).toBe('VIIRS');
    await expect(page.getByText('Histórico de Detecções', { exact: true })).toBeVisible();
    await expect(page.getByText('Histórico de Detecções', { exact: true }).locator('../../..')).toContainText('VIIRS');
  }
  const requests = await reads.since();
  for (const row of requests) {
    expect(row.origin).toBe(new URL(page.url()).origin);
    expect(row.method).toBe('GET');
    expect(row.cache).toContain('no-store');
    expect(row.contentType).toContain(row.ids ? 'application/geo+json' : 'application/json');
    if (row.ids) expect(new URL(row.path, row.origin).searchParams.get('run_id')).toBe(historical ? runId : null);
  }
  const path = info.outputPath('leitura-e-mapa.json');
  await writeFile(path, JSON.stringify({
    scenario, runId, clock, mobile, browserVersion: page.context().browser()?.version(),
    metrics, requests, sqlObservations, observations: await observations(),
  }, null, 2));
  await info.attach('Leitura HTTP e mapa', { path, contentType: 'application/json' });
}

test('compiled desktop map reads the isolated SQL grid and keeps telemetry usable', async ({ page }, info) => {
  await journey(page, info, false);
});

test.describe('mobile', () => {
  test.use({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  test('compiled mobile map reads and selects the SQL grid by touch', async ({ page }, info) => {
    await journey(page, info, true);
  });
});
