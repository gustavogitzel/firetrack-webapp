import { test, expect } from '@playwright/test';
import { summarizeCellDetections } from '../../src/features/risk/utils/cell-detections';
import type { HistoryComparison } from '../../src/features/risk/api/useNationalHistory';
import { brazilStates } from '../../src/features/spatial/utils/brazil-states';

const endpoint = 'http://127.0.0.1:8000/api/v1/risk/local/national-24h';
test.use({ baseURL: 'http://127.0.0.1:5173', channel: process.env.PLAYWRIGHT_CHANNEL, timezoneId: 'Asia/Tokyo', viewport: { width: 1440, height: 900 } });

test('uma detecção compartilhada conta uma vez no mapa e uma em cada fonte', () => {
  const point: HistoryComparison['detections']['features'][number] = {
    type: 'Feature', geometry: { type: 'Point', coordinates: [-50, -3] },
    properties: { id: 1, uf: 'PA', cell_no: 10178, alert: true, prospective: true,
      detected_at: '2026-11-28T01:40:00Z', satellite: 'GOES-19', source: 'INPE', sources: ['INPE', 'NASA_FIRMS'],
      frp: null, confidence: null, municipality: 'Pacajá', state: 'PA' },
  };
  const comparison: HistoryComparison = { start: '2026-11-28T00:00:00Z', end: '2026-11-28T03:00:00Z',
    generated_at: '2026-11-28T01:00:00Z', run_id: 'test', threshold: 0.95, reconstructed: false, upcoming: false, ongoing: false,
    alert_cells: 1, matched_cells: 1, observed_without_alert: 0, sources_checked: ['INPE', 'NASA_FIRMS'],
    sources: { INPE: 2, NASA_FIRMS: 1 }, detections: { type: 'FeatureCollection', features: [
      { ...point, properties: { ...point.properties, id: 2, sources: ['INPE'], prospective: false, detected_at: '2026-11-28T00:10:00Z' } },
      point,
    ] } };
  const actual = summarizeCellDetections(comparison, 'PA', 10178, '');
  expect(actual.label).toBe('1 detecção na célula');
  expect(actual.providers.map(p => p.count)).toEqual([1, 1]);
  expect(summarizeCellDetections(comparison, 'PA', 10178, '', 'observation').providers.map(p => p.count)).toEqual([2, 1]);
  const replay = summarizeCellDetections({ ...comparison, reconstructed: true }, 'PA', 10178, '');
  expect(replay.label).toBe('2 detecções na célula');
  expect(replay.providers.map(p => p.count)).toEqual([2, 1]);
  expect(summarizeCellDetections(comparison, 'PA', 10179, 'INPE').providers.map(p => p.count)).toEqual([0, null]);
});

test('compara a emissão arquivada com focos na sua janela e na célula', async ({ page, request }) => {
  const index = await (await request.get(endpoint + '/issues?day=2026-12-02')).json();
  const issue = index.issues.find((i: { issued_at: string }) => Date.parse(i.issued_at) === Date.parse('2026-12-02T12:00:00Z'));
  expect(issue).toBeTruthy();
  const expected = await (await request.get(endpoint + '/observations', {
    params: { day: '2026-12-02', run_id: issue.run_id, trial: true },
  })).json();
  await page.goto('/?dia=2026-12-02');
  const history = page.getByRole('region', { name: 'Histórico de previsões' });
  await history.getByLabel('Emissão · Brasília').selectOption(issue.run_id);
  await history.getByText('Opções do histórico').click();
  await expect(history).not.toContainText(/corte|escore|score/i);
  if (expected.matched_cells) {
    const hit = expected.detections.features.find(({ properties: p }: { properties: { prospective: boolean; alert: boolean } }) => p.prospective && p.alert).properties;
    await history.getByText('Explorar por estado').click();
    await history.getByRole('combobox', { name: 'Estado', exact: true }).selectOption(hit.uf);
    const records = expected.detections.features.filter(({ properties: p }: { properties: { uf: string; cell_no: number; prospective: boolean } }) => p.uf === hit.uf && p.cell_no === hit.cell_no && p.prospective);
    await history.getByLabel('Células com detecção').selectOption(String(hit.cell_no));
    await expect(page.getByText(records.length === 1 ? '1 detecção na célula' : records.length + ' detecções na célula', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Ver evento de incêndio previsto' }).click();
    const drawer = page.getByRole('dialog');
    await expect(drawer.getByRole('heading', { name: 'Detecções nesta célula' })).toBeVisible();
    await expect(drawer.getByRole('region', { name: 'Detecções nesta célula' }).getByText('INPE', { exact: true })).toBeVisible();
    await drawer.getByRole('button', { name: 'Fechar detalhes da previsão' }).click();
    await page.getByRole('button', { name: 'Fechar resumo da previsão' }).click();
  }
  await history.getByRole('combobox', { name: 'Camadas', exact: true }).selectOption('observed');
  await expect(history.getByText('Explorar por estado')).toBeVisible();
  await history.getByLabel('Fonte das detecções').selectOption('NASA_FIRMS');
  await expect(history.getByLabel('Fonte das detecções')).toHaveValue('NASA_FIRMS');
  await history.getByRole('button', { name: 'Voltar ao vivo' }).click();
  await expect(page.getByRole('button', { name: 'Histórico de previsões' })).toBeVisible();
  await expect(page).not.toHaveURL(/dia=/);
});

test('navega por dia, mantém a emissão e alterna a janela de 24h em tela estreita', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?dia=2026-12-03');
  const history = page.getByRole('region', { name: 'Histórico de previsões' });
  const index = await (await request.get(endpoint + '/issues?day=2026-12-03')).json();
  await expect(history.getByLabel('Emissão · Brasília')).toHaveValue(index.prior_run_id);
  const issue = index.issues.find((i: { issued_at: string }) => Date.parse(i.issued_at) === Date.parse('2026-12-02T12:00:00Z'));
  await history.getByLabel('Emissão · Brasília').selectOption(issue.run_id);
  await history.getByText('Opções do histórico').click();
  await expect(history.getByText(new RegExp('Janela de 03/12,? 00:00 até 03/12,? 09:00'))).toBeVisible();
  await history.getByRole('button', { name: 'Ver as 24 horas da emissão' }).click();
  await expect(history.getByText(new RegExp('Janela de 02/12,? 09:00 até 03/12,? 09:00'))).toBeVisible({ timeout: 25_000 });
  await history.getByLabel('Dia em Brasília').fill('2026-11-13');
  await expect(history.getByText(/Sem emissão arquivada/)).toBeVisible();
  await history.getByRole('button', { name: 'Reproduzir histórico' }).click();
  await expect(history.getByLabel('Dia em Brasília')).toHaveValue('2026-11-14', { timeout: 15000 });
  await history.getByRole('button', { name: 'Pausar histórico' }).click();
  await history.getByRole('button', { name: 'Dia anterior' }).click();
  await expect(history.getByLabel('Dia em Brasília')).toHaveValue('2026-11-13');
});

test('uma nova emissão no catálogo preserva a seleção e a câmera do mapa', async ({ page, request }) => {
  const index = await (await request.get(endpoint + '/issues?day=2026-12-03')).json();
  const selected = index.prior_run_id;
  expect(selected).toBeTruthy();
  let second = false;
  await page.route(endpoint + '/issues?day=2026-12-03', route => {
    const newer = { ...index.issues[0], run_id: 'fixture-next-reference' };
    return route.fulfill({ json: second ? { ...index, prior_run_id: newer.run_id, issues: [newer, ...index.issues] } : index });
  });
  await page.goto('/tests/client/map-probe.html?dia=2026-12-03');
  const history = page.getByRole('region', { name: 'Histórico de previsões' });
  const emission = history.getByRole('combobox', { name: 'Emissão · Brasília' });
  await expect(emission).toHaveValue(selected);
  await expect(emission).toBeVisible();
  const camera = await page.evaluate(async () => {
    const map = (await import('/tests/client/map-probe.tsx')).getMap();
    map.jumpTo({ center: [-56, -12], zoom: 6 });
    return [map.getCenter().lng, map.getCenter().lat, map.getZoom()];
  });
  second = true;
  await page.evaluate(async () => (await import('/tests/client/map-probe.tsx')).refreshRisk());
  await expect(emission.locator('option')).toHaveCount(index.issues.length + 1);
  await expect(emission).toHaveValue(selected);
  await history.getByRole('combobox', { name: 'Camadas', exact: true }).selectOption('observed');
  await expect.poll(() => page.evaluate(async () => {
    const map = (await import('/tests/client/map-probe.tsx')).getMap();
    return [!!map.getLayer('national-forecast-fill'), !!map.getLayer('hotspot-point'), !!map.getLayer('unclustered-fire-point')];
  })).toEqual([false, true, false]);
  const after = await page.evaluate(async () => {
    const map = (await import('/tests/client/map-probe.tsx')).getMap();
    return [map.getCenter().lng, map.getCenter().lat, map.getZoom()];
  });
  expect(after).toEqual(camera);
});
test('distingue a reconstituição da véspera da emissão real do próprio dia', async ({ page, request }) => {
  const index = await (await request.get(endpoint + '/issues?day=2026-12-02')).json();
  expect(index.prior_reconstruction_id).toBeTruthy();
  await page.goto('/?dia=2026-12-02');
  const panel = page.getByRole('region', { name: 'Histórico de previsões' });
  await expect(panel.getByLabel('Emissão · Brasília')).toHaveValue(index.prior_reconstruction_id);
  await expect(panel.getByLabel('Fonte das detecções')).toBeHidden();
  await panel.getByText('Opções do histórico').click();
  await expect(panel.getByText(/Reconstituição calculada em/)).toBeVisible();
  const actual = index.issues.find((i: { reconstructed: boolean }) => !i.reconstructed);
  await panel.getByLabel('Emissão · Brasília').selectOption(actual.run_id);
  await expect(panel.getByText(/Previsão calculada em/)).toBeVisible();
  await expect(panel.getByText(/Reconstituição calculada em/)).toHaveCount(0);
});

test('Pacajá exibe 16 detecções, cartões por fonte e rolagem contida', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 620 });
  const index = await (await request.get(endpoint + '/issues?day=2026-11-27')).json();
  const issue = index.issues.find((i: { issued_at: string }) => Date.parse(i.issued_at) === Date.parse('2026-11-27T21:00:00-03:00'));
  await page.goto('/?dia=2026-11-27');
  const menu = page.getByRole('region', { name: 'Histórico de previsões' });
  await menu.getByLabel('Emissão · Brasília').selectOption(issue.run_id);
  await expect(menu.getByLabel('Fonte das detecções')).toBeHidden();
  await menu.getByText('Opções do histórico').click();
  await menu.getByText('Explorar por estado').click();
  await menu.getByRole('combobox', { name: 'Estado', exact: true }).selectOption('PA');
  await expect(menu.getByLabel('Células com detecção')).toBeVisible();
  await menu.getByRole('button', { name: 'Minimizar Histórico' }).click();
  await expect(menu.getByLabel('Dia em Brasília')).toBeHidden();
  await menu.getByRole('button', { name: 'Expandir Histórico' }).click();
  await expect(menu.getByRole('combobox', { name: 'Estado', exact: true })).toHaveValue('PA');
  const scroll = await menu.evaluate(el => {
    const header = el.querySelector('header')!;
    const body = header.nextElementSibling!;
    const top = header.getBoundingClientRect().top;
    body.scrollTop = body.scrollHeight;
    return { moved: body.scrollTop > 0, fixed: header.getBoundingClientRect().top === top,
      clipped: body.getBoundingClientRect().bottom <= el.getBoundingClientRect().bottom,
      pageTop: window.scrollY, horizontal: body.scrollWidth > body.clientWidth };
  });
  expect(scroll).toEqual({ moved: true, fixed: true, clipped: true, pageTop: 0, horizontal: false });
  await menu.getByLabel('Células com detecção').selectOption('10178');
  await expect(page.getByText('16 detecções na célula', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Ver evento de incêndio previsto' }).click();
  const section = page.getByRole('region', { name: 'Detecções nesta célula' });
  await expect(section.getByText('INPE', { exact: true }).locator('../..')).toContainText('16');
  await expect(section.getByText('NASA FIRMS', { exact: true }).locator('../..')).toContainText('Sem dados disponíveis');
  await expect(section.locator('li')).toHaveCount(0);
});

test('enquadra a UF nos dois modos e abre detecções com ou sem alerta', async ({ page, request }) => {
  test.setTimeout(60_000);
  await page.goto('/tests/client/map-probe.html');
  const explore = page.getByText('Explorar por estado', { exact: true });
  const state = page.getByRole('combobox', { name: 'Estado', exact: true });
  const expectStateInView = async (uf: string) => {
    await state.selectOption(uf);
    await expect.poll(() => page.evaluate(async bounds => {
      const map = (await import('/tests/client/map-probe.tsx')).getMap();
      const rect = map.getBounds();
      const [sw, ne] = bounds;
      return !map.isMoving() && rect.contains(sw) && rect.contains(ne)
        && (rect.getNorth() - rect.getSouth()) < (ne[1] - sw[1]) * 5;
    }, brazilStates[uf].bounds)).toBe(true);
    await expect(page.getByRole('button', { name: 'Fechar resumo da previsão' })).toHaveCount(0);
  };
  await explore.click();
  await expectStateInView('DF');
  await page.getByRole('button', { name: 'Histórico de previsões' }).click();
  const index = await (await request.get(endpoint + '/issues?day=2026-11-27')).json();
  const issue = index.issues.find((i: { issued_at: string }) => Date.parse(i.issued_at) === Date.parse('2026-11-27T21:00:00-03:00'));
  await page.getByLabel('Dia em Brasília').fill('2026-11-27');
  await page.getByLabel('Emissão · Brasília').selectOption(issue.run_id);
  const data = await (await request.get(endpoint + '/observations', { params: { day: '2026-11-27', run_id: issue.run_id, trial: true } })).json() as HistoryComparison;
  const points = data.detections.features.filter(f => f.properties.uf === 'PA' && f.properties.cell_no !== null);
  const silent = points.find(f => f.properties.alert === false)!;
  await explore.click();
  await expectStateInView('PA');
  const cells = page.getByLabel('Células com detecção');
  await expect(cells.locator('option')).toHaveCount(new Set(points.map(f => f.properties.cell_no)).size + 1);
  await cells.selectOption(String(silent.properties.cell_no));
  await expect(page.locator('.firetrack-popup').getByText(new RegExp('célula ' + silent.properties.cell_no + ' · sem alerta'))).toBeVisible();
  const details = page.getByRole('button', { name: 'Ver detalhes da célula' });
  await details.click();
  const drawer = page.getByRole('dialog', { name: 'Detecção observada' });
  await expect(drawer.getByText('Sem alerta previsto')).toBeVisible();
  await expect(drawer.getByText('INPE', { exact: true }).locator('../..')).toContainText(
    String(points.filter(p => p.properties.cell_no === silent.properties.cell_no && p.properties.sources.includes('INPE')).length));
  await page.keyboard.press('Escape');
  await expect(details).toBeFocused();
  await page.getByRole('combobox', { name: 'Camadas', exact: true }).selectOption('forecast');
  await expect(cells.locator('option')).toHaveCount(new Set(points.map(f => f.properties.cell_no)).size + 1);
  await expect(cells).toHaveValue(String(silent.properties.cell_no));
  await page.getByRole('button', { name: 'Ver detalhes da detecção' }).click();
  await expect(drawer).toBeVisible();
  await drawer.getByRole('button', { name: 'Fechar detalhes da detecção' }).click();
  await page.getByRole('combobox', { name: 'Camadas', exact: true }).selectOption('observed');
  await cells.selectOption('10178');
  await expect(page.locator('.firetrack-popup').getByText(/célula 10178 · com alerta/)).toBeVisible();
  await details.click();
  await expect(drawer.getByText('Alerta do modelo')).toBeVisible();
  await expect(drawer.getByRole('heading', { name: 'O que pesou na previsão' })).toBeVisible();
  await page.keyboard.press('Escape');
  const previous = await cells.inputValue();
  await page.getByRole('button', { name: 'Próxima célula' }).click();
  await expect(cells).not.toHaveValue(previous);
  await page.getByRole('button', { name: 'Célula anterior' }).click();
  await expect(cells).toHaveValue(previous);
});
