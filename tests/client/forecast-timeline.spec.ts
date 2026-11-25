import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  isolateBasemapAndTelemetry, mapSources, middleCell, middleCellPixel, moveCamera, openFixtureMap, toggleForecast,
} from './forecast-map.support';
import { archivedId, horizons, replacementId, serveTimeline } from './forecast-timeline.support';
import currentRun from '../fixtures/risk/run-current.json' with { type: 'json' };

test.use({ viewport: { width: 1440, height: 900 }, timezoneId: 'America/Sao_Paulo' });
test.describe.configure({ timeout: 60_000 });

const controlsButton = (page: Page) => page.getByRole('button', { name: 'Controles de Risco Futuro' });
const controls = (page: Page) => page.getByRole('region', { name: 'Controles da previsão' });
const slider = (page: Page) => page.getByRole('slider', { name: 'Horizonte da previsão' });
const detail = (page: Page) => page.getByRole('dialog', { name: 'Previsão da célula' });
const historyInput = (page: Page) => page.getByRole('textbox', { name: 'Identificador da emissão' });

async function start(page: Page, scenario: 'available' | 'withdrawn' | 'stale' = 'available') {
  const now = { available: '2027-03-01T00:01:00Z', withdrawn: '2027-03-03T12:01:00Z', stale: '2027-03-01T14:01:00Z' };
  await page.clock.setFixedTime(new Date(now[scenario]));
  const eventDetails = await isolateBasemapAndTelemetry(page);
  const api = await serveTimeline(page, scenario);
  await openFixtureMap(page);
  await toggleForecast(page);
  await controlsButton(page).click();
  return { ...api, eventDetails };
}

async function expectCells(page: Page, horizon: keyof typeof horizons, runId = horizons[24].metadata.run_id) {
  await expect.poll(async () => {
    const { grid, points } = await mapSources(page);
    return [grid, points].map(features => ({
      count: features.length,
      identities: [...new Set(features.map(feature => [feature.properties.run_id, feature.properties.horizon_hours].join('/')))],
    }));
  }).toEqual(Array(2).fill({ count: 9, identities: [runId + '/' + horizon] }));
}

async function expectTime(region: Locator, iso: string) {
  const time = region.locator('time[datetime="' + iso + '"]').first();
  await expect(time).toBeVisible();
  await expect(time).toHaveText(/(?:GMT|UTC|BRT|BRS|Brasília)/i);
}

test('desktop keyboard explores cumulative windows, the four-class legend and a cell outside the canvas', async ({ page }, testInfo) => {
  const { eventDetails } = await start(page);
  const panel = controls(page);
  const legend = panel.getByRole('group', { name: 'Legenda de risco' });
  for (const label of ['Baixo', 'Moderado', 'Alto', 'Crítico']) {
    await expect(legend.getByText(label, { exact: true })).toBeVisible();
  }
  await expect(panel).toContainText(/célula/i);
  await expect(panel).toContainText(/incerta|incerteza|não confirma/i);
  const sources = panel.getByText('Fonte e limitações', { exact: true });
  await sources.click();
  await expect(panel.getByRole('link', { name: 'Open-Meteo' })).toHaveAttribute('href', 'https://open-meteo.com/');
  await expect(panel.getByRole('link', { name: 'CC BY 4.0' })).toHaveAttribute('href', 'https://creativecommons.org/licenses/by/4.0/');
  for (const limitation of horizons[24].metadata.limitations) await expect(panel.getByText(limitation)).toBeVisible();
  await sources.click();
  for (const [horizon, label] of [[24, '24 horas'], [48, '48 horas'], [168, '7 dias']] as const) {
    if (horizon !== 24) await slider(page).press('ArrowRight');
    await expect(slider(page)).toHaveAttribute('aria-valuetext', label);
    await expectCells(page, horizon);
    await expectTime(panel, horizons[horizon].metadata.valid_from);
    await expectTime(panel, horizons[horizon].metadata.valid_to);
  }
  const desktopCapture = testInfo.outputPath('legenda-desktop.png');
  await page.screenshot({ path: desktopCapture });
  await testInfo.attach('Legenda e janela de sete dias', { path: desktopCapture });
  const cells = panel.getByRole('combobox', { name: 'Células visíveis' });
  await cells.focus();
  await cells.press('Home');
  if (!await cells.inputValue()) await cells.press('ArrowDown');
  const selectedId = await cells.inputValue();
  expect(selectedId).toBe(horizons[168].features[0].id);
  await cells.press('Tab');
  const openCell = panel.getByRole('button', { name: 'Ver célula' });
  await expect(openCell).toBeFocused();
  await openCell.press('Enter');
  const popup = detail(page);
  await expect(popup).toContainText(selectedId);
  await expect(popup).toContainText(horizons[168].features[0].properties.model_version);
  await expect(popup).toContainText('Esta previsão tem ressalvas de qualidade.');
  await expectTime(popup, horizons[168].metadata.valid_to);
  expect(eventDetails).toEqual([]);
  await expect(popup.getByRole('button', { name: 'Fechar previsão' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(popup).toHaveCount(0);
  await expect(controlsButton(page)).toBeFocused();
});

test('switching horizons after publication rotation replaces all map features and announces the new issue', async ({ page }) => {
  const api = await start(page);
  await expectCells(page, 24);
  await page.clock.setFixedTime(new Date('2027-03-01T12:01:00Z'));
  api.rotate();
  await slider(page).press('ArrowRight');
  await expectCells(page, 48, replacementId);
  await expect(page.getByText('Nova emissão carregada.', { exact: false })).toBeVisible();
  await expectTime(controls(page), '2027-03-01T12:00:00Z');
  await expectTime(controls(page), '2027-03-03T12:00:00Z');
  expect(api.requests.filter(url => url.pathname.endsWith('/forecasts')).every(url => !url.searchParams.has('run_id'))).toBe(true);
});

test('a slow intermediate horizon cannot restore its cells after the user reaches seven days', async ({ page }) => {
  await start(page);
  await expectCells(page, 24);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const isTwoDays = (url: string) => new URL(url).searchParams.get('horizon_hours') === '48';
  await page.route('**/risk/forecasts?**', async route => {
    if (isTwoDays(route.request().url())) await gate;
    await route.fallback();
  });
  const requested = page.waitForRequest(request => isTwoDays(request.url()));
  await slider(page).press('ArrowRight');
  await requested;
  await expect.poll(async () => (await mapSources(page)).points.length).toBe(0);
  const cancelled = page.waitForEvent('requestfailed', request => isTwoDays(request.url()));
  try {
    await slider(page).press('End');
    await expectCells(page, 168);
  } finally {
    release();
  }
  await cancelled;
  await expectTime(controls(page), horizons[168].metadata.valid_to);
  await expectCells(page, 168);
});

test('withdrawn current stays empty until history is submitted and every horizon pins the requested run', async ({ page }) => {
  const { requests } = await start(page, 'withdrawn');
  await expect(page.getByText(/Previsão indisponível/i).first()).toBeVisible();
  await expect.poll(async () => (await mapSources(page)).points.length).toBe(0);
  const historicalReads = () => requests.filter(url => url.searchParams.has('run_id'));
  await page.getByText('Consultar histórico', { exact: true }).click();
  await expect(historyInput(page)).toHaveValue(archivedId);
  expect(historicalReads()).toEqual([]);
  await page.getByRole('button', { name: 'Abrir histórico' }).click();
  await expect(controls(page)).toContainText('Publicação retirada');
  for (const horizon of [24, 48, 168] as const) {
    if (horizon !== 24) await slider(page).press('ArrowRight');
    await expectCells(page, horizon, archivedId);
  }
  expect(historicalReads().map(url => url.searchParams.get('horizon_hours'))).toEqual(['24', '48', '168']);
  expect(historicalReads().every(url => url.searchParams.get('run_id') === archivedId)).toBe(true);
  await expectTime(controls(page), '2027-03-03T12:00:00Z');
  await controls(page).getByRole('combobox', { name: 'Células visíveis' }).selectOption(middleCell.id);
  await controls(page).getByRole('button', { name: 'Ver célula' }).click();
  await expect(detail(page)).toContainText(/histórico/i);
  await expectTime(detail(page), '2027-03-10T12:00:00Z');
  await detail(page).getByRole('button', { name: 'Fechar previsão' }).click();
  await controlsButton(page).click();
  await page.getByRole('button', { name: 'Voltar à previsão atual' }).click();
  await expect(page.getByText(/Previsão indisponível/i).first()).toBeVisible();
  await expect.poll(async () => (await mapSources(page)).points.length).toBe(0);
});

test('late eligible issuance shows its age, the expected update time and a working map', async ({ page }) => {
  await start(page, 'stale');
  await expectCells(page, 24);
  await expect(page.getByText('Emissão atrasada.', { exact: true })).toBeVisible();
  await expect(controls(page)).toContainText('14 h 1 min');
  await expectTime(controls(page), horizons[24].metadata.freshness.next_expected_update);
});

test('entering an unknown historical run shows a historical error and permits returning to current', async ({ page }) => {
  const { requests } = await start(page);
  await expectCells(page, 24);
  await page.getByText('Consultar histórico', { exact: true }).click();
  const unknown = 'b'.repeat(64);
  await historyInput(page).fill(unknown);
  await page.getByRole('button', { name: 'Abrir histórico' }).click();
  await expect(page.getByText(/históric[oa].*(?:indisponível|encontrad[oa])/i).first()).toBeVisible();
  expect(requests.some(url => url.pathname.endsWith(unknown) || url.searchParams.get('run_id') === unknown)).toBe(true);
  await expect.poll(async () => (await mapSources(page)).grid.length).toBe(0);
  await page.getByRole('button', { name: 'Voltar à previsão atual' }).click();
  await expectCells(page, 24);
});

test('historical model mismatch hides the map data and a retry recovers the verified run', async ({ page }) => {
  const { requests } = await start(page);
  await expectCells(page, 24);
  const inconsistent = structuredClone(currentRun);
  inconsistent.provenance.models.find(row => row.horizon_hours === 24)!.model_version = 'f'.repeat(64);
  let corrected = false;
  await page.route('**/risk/runs/' + currentRun.run_id, route => corrected ? route.fallback() : route.fulfill({
    json: inconsistent, headers: { 'Cache-Control': 'no-store' },
  }));
  await page.getByText('Consultar histórico', { exact: true }).click();
  await expect(historyInput(page)).toHaveValue(currentRun.run_id);
  await page.getByRole('button', { name: 'Abrir histórico' }).click();
  const notice = page.getByText('Os dados históricos divergem para a emissão selecionada.', { exact: true });
  await expect(notice).toBeVisible();
  await expect.poll(() => mapSources(page)).toEqual({ grid: [], points: [] });
  const cells = controls(page).getByRole('combobox', { name: 'Células visíveis' });
  await expect(cells).toBeDisabled();
  corrected = true;
  await page.getByRole('button', { name: 'Tentar novamente' }).click();
  await expectCells(page, 24, currentRun.run_id);
  await expect(notice).toHaveCount(0);
  await expect(cells).toBeEnabled();
  expect(requests.filter(url => url.searchParams.get('run_id') === currentRun.run_id)).toHaveLength(2);
  await expect(controls(page)).toContainText('Emissão histórica');
});

test.describe('mobile touch', () => {
  test.use({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });

  test('operates the horizon controls and reads a cell in the phone viewport', async ({ page }, testInfo) => {
    await page.clock.setFixedTime(new Date('2027-03-01T00:01:00Z'));
    await isolateBasemapAndTelemetry(page);
    await serveTimeline(page);
    await openFixtureMap(page);
    await moveCamera(page, [0.0135, 0.0135], 12);
    expect(await page.evaluate(() => [innerWidth, navigator.maxTouchPoints > 0])).toEqual([390, true]);
    await page.getByRole('button', { name: 'Camadas & Satélites' }).tap();
    await page.locator('label').filter({ has: page.getByRole('switch', { name: 'Risco Futuro' }) }).tap();
    await page.getByRole('button', { name: 'Mapa em Tempo Real' }).tap();
    await controlsButton(page).tap();
    const range = slider(page);
    await expectCells(page, 24);
    for (const [fraction, horizon] of [[0.5, 48], [0.97, 168]] as const) {
      await range.scrollIntoViewIfNeeded();
      const track = (await range.boundingBox())!;
      await page.touchscreen.tap(track.x + track.width * fraction, track.y + track.height / 2);
      await expectCells(page, horizon);
    }
    const panel = controls(page);
    await panel.getByRole('combobox', { name: 'Células visíveis' }).selectOption(middleCell.id);
    await panel.getByRole('button', { name: 'Ver célula' }).tap();
    await expect(detail(page)).toContainText(middleCell.id);
    await expect(detail(page)).toContainText('7 dias');
    await expect(detail(page)).toContainText('Dados meteorológicos ausentes.');
    const bounds = (await detail(page).boundingBox())!;
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(390);
    const mobileCapture = testInfo.outputPath('detalhe-mobile.png');
    await page.screenshot({ path: mobileCapture });
    await testInfo.attach('Detalhe de sete dias em tela de toque', { path: mobileCapture });
    await detail(page).getByRole('button', { name: 'Fechar previsão' }).tap();
    await expect(detail(page)).toHaveCount(0);
    const pixel = await middleCellPixel(page, 'unclustered-fire-point');
    await page.touchscreen.tap(pixel.x, pixel.y);
    await expect(detail(page)).toContainText(middleCell.id);
    await expect(detail(page)).toContainText('7 dias');
  });
});
