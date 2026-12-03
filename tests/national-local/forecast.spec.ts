import { expect, test } from '@playwright/test';
import type { NationalForecast, StateForecast } from '../../src/features/risk/api/useLocalNationalForecast';
import { calculateFireRisk, fireRiskGrades } from '../../src/features/telemetry/utils/fire-risk';
import type { APIRequestContext, Locator } from '@playwright/test';
import { randomUUID } from 'node:crypto';

const endpoint = 'http://127.0.0.1:8000/api/v1/risk/local/national-24h';

test('distingue eventos e focos do mapa das detecções após o cálculo', async ({ page, request }) => {
  const forecast = await (await request.get(await preferredEndpoint(request))).json() as NationalForecast;
  const cell = forecast.features.find(f => f.properties.selected) ?? forecast.features[0];
  const { uf, cell_no, marker } = cell.properties;
  const [longitude, latitude] = marker.coordinates;
  const { issued_at, generated_at, valid_to, run_id, threshold } = forecast.metadata;
  const before = new Date(Date.parse(issued_at) - 3_600_000).toISOString();
  const events = Array.from({ length: 6 }, (_, i) => ({
    id: randomUUID(), status: 'active', municipality: null, state: uf, anomaly_count: 20,
    first_detected_at: before, last_detected_at: before, satellites: ['GOES-19'], max_frp: null, total_frp: null,
    centroid: i === 5 ? { longitude: 0, latitude: 0 } : { longitude, latitude },
  }));
  await page.route('**/fire-events/current?*', route => route.fulfill({ json: events }));
  await page.route('**/anomalies/current?*', route => route.fulfill({ json: {
    type: 'FeatureCollection', features: [marker, marker, { type: 'Point', coordinates: [0, 0] }].map((geometry, id) => ({
      type: 'Feature', geometry, properties: { id, source: 'INPE', satellite: 'GOES-19', detected_at: before,
        frp: null, confidence: null, municipality: null, state: uf },
    })),
  } }));
  await page.route('**/national-24h/observations?*', route => route.fulfill({ json: {
    start: issued_at, end: valid_to, generated_at, run_id, threshold, upcoming: false, ongoing: true,
    sources_checked: ['INPE'], sources: { INPE: 0, NASA_FIRMS: 0 }, alert_cells: 1, matched_cells: 0,
    observed_without_alert: 0, detections: { type: 'FeatureCollection', features: [] },
  } }));
  await page.goto('/');
  await page.getByText('Explorar por estado').click();
  await page.getByRole('combobox', { name: 'Estado', exact: true }).selectOption(uf);
  await page.getByLabel('Células da previsão').selectOption(String(cell_no));
  const popup = page.locator('.firetrack-popup');
  await expect(popup).toContainText('5 eventos no mapa · últimas 24 h');
  await expect(popup).toContainText('0 detecções após o cálculo');
  await popup.getByRole('button', { name: /Ver evento|Ver análise/ }).click();
  const drawer = page.getByRole('dialog');
  await expect(drawer).toContainText('5 eventos no mapa · últimas 24 h');
  await expect(drawer).toContainText('Observação após o cálculo');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Focos', exact: true }).click();
  await expect(popup).toContainText('2 focos no mapa · últimas 24 h');
  await expect(popup).toContainText('0 detecções após o cálculo');
});

async function preferredEndpoint(request: APIRequestContext) {
  const response = await request.get(endpoint);
  expect(response.ok()).toBe(true);
  const forecast = await response.json() as NationalForecast;
  return forecast.metadata.trial_threshold == null ? endpoint : endpoint + '?trial=true';
}

async function checkForecastSignals(panel: Locator, cell: StateForecast) {
  const evidence = cell.properties.evidence;
  if (!evidence) return;
  const section = panel.getByRole('region', { name: 'O que pesou na previsão' });
  const weighted = Object.entries(evidence.contributions).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
  const [key, value] = weighted[0];
  if (value !== 0) {
    const sources: Record<string, string> = { thermal: 'INPE', goes: 'GOES', weather: 'GFS', location: 'Grade', calendar: 'Calendário' };
    await expect(section.getByText(/Maior influência|Entre os sinais mais fortes/)).toContainText(sources[key]);
    await expect(section.getByRole('heading', { level: 4 }).first()).toContainText(value > 0 ? 'favorec' : 'contra');
    await expect(section.getByRole('listitem')).toHaveCount(4);
  }
  await expect(section.getByText('Ver cálculo do modelo')).toHaveCount(0);
}

function expectedCriticality({ properties: { evidence } }: StateForecast) {
  const risk = calculateFireRisk(evidence?.temperature_mean_c, evidence?.humidity_min_pct, evidence?.wind_max_kmh, evidence?.frp_max_mw);
  return risk ? fireRiskGrades[risk.level] + '/5 · Risco ' + risk.level.toLocaleLowerCase('pt-BR') : 'Indisponível para esta emissão.';
}

test.use({ baseURL: 'http://127.0.0.1:5173', channel: process.env.PLAYWRIGHT_CHANNEL, viewport: { width: 1440, height: 900 } });

test('abre com os alertas da política da emissão e mantém links de comparação anteriores', async ({ page, request }) => {
  test.setTimeout(60_000);
  const base = await (await request.get(endpoint)).json() as NationalForecast;
  const comparison = await (await request.get(await preferredEndpoint(request))).json() as NationalForecast;
  const count = (data: NationalForecast) => data.features.filter(f => f.properties.selected).length;
  const menu = page.getByRole('region', { name: 'Previsão nacional de 24 horas' });
  await page.goto('/');
  await expect(menu.getByRole('status')).toContainText(count(comparison) + ' alerta', { timeout: 20_000 });
  await expect(menu).not.toContainText(/corte|escore|score/i);
  await menu.getByRole('button', { name: 'Minimizar Risco Futuro' }).click();
  await expect(menu.getByRole('status')).toHaveCount(0);
  await menu.getByRole('button', { name: 'Expandir Risco Futuro' }).click();
  await expect(menu.getByRole('status')).toContainText(count(comparison) + ' alerta', { timeout: 20_000 });
  await page.goto('/?corte=original');
  await expect(menu.getByRole('status')).toContainText(count(base) + ' alerta', { timeout: 20_000 });
});

test('mostra a referência disponível quando a emissão ainda não tem o corte atualizado', async ({ page, request }) => {
  const base = await (await request.get(endpoint)).json() as NationalForecast;
  base.metadata.trial_threshold = null;
  await page.route(endpoint, route => route.fulfill({ json: base }));
  let trials = 0;
  page.on('request', r => { if (r.url() === endpoint + '?trial=true') trials++; });
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'Previsão nacional de 24 horas' }).getByRole('status')).toContainText(base.features.filter(f => f.properties.selected).length + ' alerta');
  expect(trials).toBe(0);
});

test('o mapa principal consulta o backend local e permite explorar a emissão nacional vigente', async ({ page, request }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  const requests: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', r => requests.push(r.url()));
  const reading = page.waitForResponse(await preferredEndpoint(request));
  await page.goto('/');
  const response = await reading;
  expect(response.ok()).toBe(true);
  const { features, metadata } = await response.json() as NationalForecast;
  const leading = features.filter(f => f.properties.state_top);
  expect(new Set(leading.map(f => f.properties.uf)).size).toBe(27);
  expect(leading.reduce((sum, f) => sum + f.properties.cell_count, 0)).toBe(metadata.cell_count);
  const active = features.filter(f => f.properties.selected);
  expect(features.every(f => f.properties.selected === (f.properties.score >= metadata.threshold))).toBe(true);
  const controls = page.getByRole('region', { name: 'Previsão nacional de 24 horas' });
  const counter = controls.getByRole('status');
  await expect(page.getByRole('heading', { name: 'Risco Futuro · 24 h' })).toBeVisible();
  await expect(page.locator('.maplibregl-canvas')).toBeVisible();
  const expectedCount = active.length + (active.length === 1 ? ' alerta previsto' : ' alertas previstos');
  await expect(counter).toHaveText(expectedCount);
  await expect(page.getByRole('button', { name: /tanstack query devtools/i })).toHaveCount(0);
  await page.getByText('Explorar por estado').click();
  const selector = page.getByRole('combobox', { name: 'Estado', exact: true });
  if (active.length) {
    const { uf, cell_no, evidence } = active[0].properties;
    await selector.selectOption(uf);
    await expect(page.getByText('Alerta do modelo', { exact: true })).toHaveCount(0);
    await page.getByLabel('Células da previsão').selectOption(String(cell_no));
    await expect(page.getByText('Alerta do modelo', { exact: true })).toBeVisible();
    await expect(page.getByRole('group', { name: 'Criticidade estimada de propagação' })).toContainText(expectedCriticality(active[0]));
    const openEvent = page.getByRole('button', { name: 'Ver evento de incêndio previsto' });
    await openEvent.click();
    const panel = page.getByRole('dialog', { name: 'Evento de incêndio previsto' });
    await expect(panel).toBeVisible();
    await expect(panel.getByRole('group', { name: 'Criticidade estimada de propagação' })).toContainText(expectedCriticality(active[0]));
    await expect(panel).not.toContainText(/corte|escore|score/i);
    await expect(panel.getByRole('heading', { name: new RegExp(uf + ' · célula ' + cell_no) })).toBeVisible();
    if (evidence) {
      await checkForecastSignals(panel, active[0]);
      const readings = panel.getByRole('region', { name: 'Dados da célula' });
      await expect(readings.getByText('Detecções anteriores').locator('../..')).toContainText(evidence.thermal_count.toLocaleString('pt-BR'));
      await readings.getByRole('button', { name: 'Meteorologia' }).click();
      await expect(readings.getByText('Umidade mínima').locator('../..')).toContainText(
        evidence.humidity_min_pct.toLocaleString('pt-BR', { maximumFractionDigits: 1 }));
      await readings.getByRole('button', { name: 'Satélites' }).click();
      await expect(readings.getByText('Detecções anteriores')).toBeVisible();
    }
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await expect(openEvent).toBeFocused();
  }
  const second = active.find(f => !f.properties.state_top);
  if (second) {
    const p = second.properties;
    await selector.selectOption(p.uf);
    await page.getByLabel('Células da previsão').selectOption(String(p.cell_no));
    await page.getByRole('button', { name: 'Ver evento de incêndio previsto' }).click();
    const panel = page.getByRole('dialog');
    await expect(panel.getByRole('heading', { name: new RegExp(p.uf + ' · célula ' + p.cell_no + '$') })).toBeVisible();
    expect(p.evidence).toBeTruthy();
    await checkForecastSignals(panel, second);
    await panel.getByRole('button', { name: 'Fechar detalhes da previsão' }).click();
    await page.getByLabel('Células da previsão').selectOption(String(leading.find(f => f.properties.uf === p.uf)!.properties.cell_no));
    await expect(page.getByText('Célula ' + p.cell_no + ' · 10 km', { exact: true })).toHaveCount(0);
  }
  const silent = features.find(f => !f.properties.selected);
  if (silent) {
    await selector.selectOption(silent.properties.uf);
    await page.getByLabel('Células da previsão').selectOption(String(silent.properties.cell_no));
    await expect(page.getByText('Sem alerta previsto', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Ver análise da célula' }).click();
    const panel = page.getByRole('dialog', { name: 'Análise da célula' });
    await checkForecastSignals(panel, silent);
    await expect(panel.getByRole('group', { name: 'Criticidade estimada de propagação' })).toContainText(expectedCriticality(silent));
    await expect(panel.getByText('Sem alerta previsto')).toBeVisible();
    await panel.getByRole('button', { name: 'Fechar detalhes da previsão' }).click();
  }
  await selector.selectOption('');
  await expect(page.locator('.maplibregl-popup')).toHaveCount(0);
  await page.getByText('Explorar por estado').click();
  const layers = page.getByRole('button', { name: /Camadas & Satélites/ });
  await layers.click();
  const toggle = page.getByLabel('Risco Futuro', { exact: true });
  await page.getByText('Risco Futuro', { exact: true }).click();
  await expect(toggle).not.toBeChecked();
  await expect(controls).toHaveCount(0);
  await toggle.press('Space');
  await expect(toggle).toBeChecked();
  await expect(counter).toHaveText(expectedCount);
  expect(requests.filter(url => url.includes('/api/v1/')).every(url => url.startsWith('http://127.0.0.1:8000/'))).toBe(true);
  expect(requests.some(url => url.includes('/api/v1/fire-events/current'))).toBe(true);
  expect(requests.some(url => url.includes('/ensaio-dados/'))).toBe(false);
  expect(errors).toEqual([]);
});

test('consulta a previsão pelo seletor de UF em tela estreita', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 820 });
  await page.goto('/');
  await page.getByText('Explorar por estado').click();
  await page.getByRole('combobox', { name: 'Estado', exact: true }).selectOption('PA');
  await page.getByLabel('Células da previsão').selectOption({ index: 1 });
  await page.getByRole('button', { name: /Ver evento de incêndio previsto|Ver análise da célula/ }).click({ timeout: 12_000 });
  const panel = page.getByRole('dialog');
  await expect(panel.getByRole('heading', { name: /PA · célula/ })).toBeVisible();
  await expect(panel.getByRole('group', { name: 'Criticidade estimada de propagação' })).toBeVisible();
  await panel.getByRole('button', { name: 'Meteorologia' }).click();
  await expect(panel.getByText('Chuva acumulada')).toBeInViewport();
  expect(await panel.evaluate(element => element.scrollWidth <= element.clientWidth)).toBeTruthy();
  await panel.getByRole('heading', { name: 'Emissão e validade' }).scrollIntoViewIfNeeded();
  await expect(panel.getByText(/LightGBM nacional/)).toBeVisible();
  await panel.getByRole('button', { name: 'Fechar detalhes da previsão' }).click();
  await expect(panel).toHaveCount(0);
});

test('os pontos roxos agrupam apenas alertas e abrem a célula clicada no mapa', async ({ page, request }) => {
  test.setTimeout(90_000);
  const reading = page.waitForResponse(await preferredEndpoint(request));
  await page.goto('/tests/client/map-probe.html');
  const { features } = await (await reading).json() as NationalForecast;
  const active = features.filter(f => f.properties.selected);
  const sourceId = 'national-forecast-points';
  const keys = active.map(({ properties: p }) => p.uf + '/' + p.cell_no).sort();
  const mapped = () => page.evaluate(async id => {
    const map = (await import('/tests/client/map-probe.tsx')).getMap();
    const source = map?.getSource(id);
    if (!source) return null;
    const points = (await source.getData()).features;
    return points.map(({ properties: p }) => p.uf + '/' + p.cell_no).sort();
  }, sourceId);
  await expect.poll(mapped).toEqual(keys);
  const rendered = () => page.evaluate(async () => {
    const map = (await import('/tests/client/map-probe.tsx')).getMap();
    const layers = ['national-forecast-clusters', 'unclustered-national-forecast-point'];
    if (!layers.every(id => map.getLayer(id))) return [];
    const rect = map.getCanvas().getBoundingClientRect();
    return map.queryRenderedFeatures({ layers }).map(f => {
      const pixel = map.project(f.geometry.coordinates);
      return { count: f.properties.point_count ?? 1, x: rect.x + pixel.x, y: rect.y + pixel.y };
    });
  });
  await expect.poll(async () => (await rendered()).reduce((sum, item) => sum + item.count, 0)).toBe(active.length);
  const group = (await rendered()).find(f => f.count > 1);
  if (group) {
    const zoom = () => page.evaluate(async () => (await import('/tests/client/map-probe.tsx')).getMap().getZoom());
    const initial = await zoom();
    await page.mouse.click(group.x, group.y);
    await expect.poll(zoom).toBeGreaterThan(initial + 0.4);
    await expect(page.getByText('Alerta do modelo', { exact: true })).toHaveCount(0);
  }

  await page.getByRole('button', { name: 'Camadas & Satélites' }).click();
  await page.getByRole('switch', { name: 'Clusterizar Focos (Zoom)' }).click();
  await page.getByRole('button', { name: 'Mapa em Tempo Real' }).click();
  await expect.poll(() => page.evaluate(async () => {
    const map = (await import('/tests/client/map-probe.tsx')).getMap();
    return !!map.getLayer('unclustered-national-forecast-point') && !map.getLayer('national-forecast-clusters') && !map.getLayer('fire-clusters');
  })).toBe(true);
  await expect.poll(mapped).toEqual(keys);
  const cell = active.find(f => !f.properties.state_top) ?? active[0];
  if (cell) {
    const { uf, cell_no, marker } = cell.properties;
    const center = marker.coordinates;
    await page.evaluate(async location => {
      const map = (await import('/tests/client/map-probe.tsx')).getMap();
      map.jumpTo({ center: location, zoom: 9 });
    }, center);
    const position = () => page.evaluate(async ({ center, uf, cell_no }) => {
      const map = (await import('/tests/client/map-probe.tsx')).getMap();
      const at = map.project(center);
      const hits = map.queryRenderedFeatures(at, { layers: ['unclustered-national-forecast-point'] });
      if (!hits.some(f => f.properties.uf === uf && f.properties.cell_no === cell_no)) return null;
      const rect = map.getCanvas().getBoundingClientRect();
      return { x: rect.x + at.x, y: rect.y + at.y };
    }, { center, uf, cell_no });
    await expect.poll(position).not.toBeNull();
    const point = (await position())!;
    await page.mouse.click(point.x, point.y);
    await expect(page.getByText('Célula ' + cell_no + ' · 10 km', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Ver evento de incêndio previsto' }).click();
    await expect(page.getByRole('dialog').getByRole('heading', { name: new RegExp(uf + ' · célula ' + cell_no + '$') })).toBeVisible();
    await page.keyboard.press('Escape');
  }
  await page.getByRole('button', { name: 'Camadas & Satélites' }).click();
  await page.getByText('Risco Futuro', { exact: true }).click();
  await expect.poll(mapped).toBeNull();
});
