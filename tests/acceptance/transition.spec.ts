import { expect, test, type Locator } from '@playwright/test';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { forecastControls, forecastTrigger, openCompiledMap, visibleCells } from './compiled-map.support';
import { toggleForecast } from '../client/forecast-map.support';

const transitionDir = process.env.P54_TRANSITION_DIR;

async function swapSnapshot(directory: string, action: 'withdraw' | 'restore') {
  await writeFile(join(directory, action + '.request'), action + '\n', { flag: 'wx' });
  await expect.poll(() => existsSync(join(directory, action + '.ready')), {
    timeout: 300_000, intervals: [250, 500, 1000], message: 'Waiting for the SQL snapshot to ' + action,
  }).toBe(true);
}

function visibleIds(selector: Locator) {
  return selector.locator('option').evaluateAll(options => options.map(option => (option as HTMLOptionElement).value).filter(Boolean));
}

test('the open compiled map removes a withdrawn release and recovers the restored SQL publication', async ({ page }, testInfo) => {
  test.skip(!transitionDir, 'Requires the disposable snapshot transition runner.');
  test.setTimeout(850_000);
  const directory = resolve(transitionDir!);
  await mkdir(directory, { recursive: true });
  for (const signal of ['withdraw.request', 'withdraw.ready', 'restore.request', 'restore.ready']) {
    expect(existsSync(join(directory, signal)), 'The transition directory must be fresh').toBe(false);
  }

  const currentPath = '/api/v1/risk/forecasts?horizon_hours=24';
  const reference = await page.request.get(currentPath);
  expect(reference.ok()).toBe(true);
  const original = await reference.json();
  expect(original.metadata.historical).toBe(false);
  const ids = original.features.map((cell: { id: string }) => cell.id);
  expect(ids).toHaveLength(9);
  expect(new Set(ids).size).toBe(9);
  const sample = original.features[4];
  const clock = '2027-03-01T00:01:00Z';
  const reads: { path: string; status: number; elapsedMs: number }[] = [];
  let documents = 0;
  const start = performance.now();
  page.on('request', request => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) documents++;
  });
  page.on('response', response => {
    const url = new URL(response.url());
    if (url.pathname.startsWith('/api/v1/')) reads.push({
      path: url.pathname + url.search, status: response.status(), elapsedMs: Math.round(performance.now() - start),
    });
  });
  const { detailRequests } = await openCompiledMap(page, clock);
  const observedDetailsAtStart = detailRequests.length;
  await toggleForecast(page);
  const trigger = forecastTrigger(page);
  const controls = forecastControls(page);
  const cells = visibleCells(page);
  const popup = page.getByRole('dialog', { name: 'Previsão da célula' });
  await trigger.click();
  await expect.poll(() => visibleIds(cells), { timeout: 15_000 }).toEqual(ids);
  const cellIdsBefore = await visibleIds(cells);
  await cells.selectOption(sample.id);
  await controls.getByRole('button', { name: 'Ver célula' }).click();
  await expect(popup).toContainText(sample.id);
  expect(reads.some(read => read.path.startsWith('/api/v1/risk/forecasts?') && read.status === 200)).toBe(true);
  const navigationCount = documents;
  expect(navigationCount).toBe(1);
  const capture = async (label: string) => {
    const path = testInfo.outputPath(label + '.png');
    await page.screenshot({ path });
    await testInfo.attach(label, { path, contentType: 'image/png' });
  };
  const beforeWithdrawal = reads.length;
  await capture('antes-da-retirada');
  await swapSnapshot(directory, 'withdraw');

  await expect(page.getByText(/Previsão indisponível\. A publicação foi retirada\./)).toBeVisible({ timeout: 150_000 });
  await expect(popup).toHaveCount(0);
  expect(reads.slice(beforeWithdrawal).some(read => read.path.startsWith('/api/v1/risk/forecasts?') && read.status === 503)).toBe(true);
  await trigger.click();
  await expect(cells).toBeDisabled();
  const cellIdsAfterWithdrawal = await visibleIds(cells);
  expect(cellIdsAfterWithdrawal).toEqual([]);
  const withdrawn = await page.request.get(currentPath);
  expect(withdrawn.status()).toBe(503);
  const withdrawalCode = (await withdrawn.json()).error.code;
  expect(withdrawalCode).toBe('release_withdrawn');
  await capture('publicacao-retirada');

  await trigger.click();
  const hotspotsResponse = page.waitForResponse(response => new URL(response.url()).pathname === '/api/v1/anomalies/current' && response.ok());
  await page.getByRole('button', { name: 'Focos', exact: true }).click();
  const hotspots = await (await hotspotsResponse).json();
  expect(hotspots.features.length).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Eventos', exact: true }).click();
  await swapSnapshot(directory, 'restore');
  const retry = page.getByRole('button', { name: 'Tentar novamente' });
  const retryRequested = await retry.isVisible();
  if (retryRequested) await retry.click();
  await trigger.click();
  await expect.poll(() => visibleIds(cells), { timeout: 75_000 }).toEqual(ids);
  const cellIdsAfterRecovery = await visibleIds(cells);
  await expect(popup).toHaveCount(0);
  await expect(controls.getByRole('button', { name: 'Ver célula' })).toBeDisabled();
  await expect(page.getByText(/Previsão indisponível/)).toHaveCount(0);
  const restored = await (await page.request.get(currentPath)).json();
  expect(restored.metadata.run_id).toBe(original.metadata.run_id);
  expect(restored.features.map((cell: { id: string }) => cell.id)).toEqual(ids);
  await cells.selectOption(sample.id);
  await controls.getByRole('button', { name: 'Ver célula' }).click();
  await expect(popup).toContainText(sample.properties.model_version);
  await capture('publicacao-restaurada');
  expect(detailRequests).toHaveLength(observedDetailsAtStart);
  expect(documents).toBe(navigationCount);
  expect(reads.filter(read => read.path.includes('/api/v1/risk/runs/') || read.path.includes('run_id='))).toEqual([]);
  const report = {
    originalRunId: original.metadata.run_id, restoredRunId: restored.metadata.run_id,
    cellIdsBefore, cellIdsAfterWithdrawal, cellIdsAfterRecovery, documentsLoaded: documents,
    withdrawalCode, observedHotspotsDuringWithdrawal: hotspots.features.length,
    newEventDetailRequests: detailRequests.length - observedDetailsAtStart, retryRequested, reads,
  };
  const reportPath = testInfo.outputPath('transicao.json');
  await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n');
  await testInfo.attach('transicao', { path: reportPath, contentType: 'application/json' });
});
