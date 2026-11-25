import { expect, test } from '@playwright/test';

const origin = 'http://127.0.0.1:5173';
const availableRun = '9c58288b63809ceb6eb62e3d45798b29cf1dd63b4894c0f58a0b1ae853b7858c';
const withdrawnRun = '8852848fe0afd86a30d212bf0ea5c3494a6c7255d309a3e85fa45bd739ef8875';

test.use({ channel: process.env.PLAYWRIGHT_CHANNEL });

test('the webapp client reads the isolated forecast API through the Vite gateway', async ({ page }) => {
  await page.route(origin + '/rehearsal-probe', route => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><title>FireTrack</title>',
  }));
  await page.goto(origin + '/rehearsal-probe');

  const read = async (path: string, status: number, mediaType = 'application/json') => {
    const result = await page.evaluate(async (path) => {
      const { apiClient } = await import('/src/core/lib/api-client.ts');
      const response = await apiClient.get(path, { validateStatus: () => true });
      return {
        body: response.data,
        url: response.request.responseURL,
        status: response.status,
        mediaType: response.headers['content-type'],
        cache: response.headers['cache-control'],
      };
    }, '/api/v1/risk' + path);
    expect(result.url).toBe(origin + '/api/v1/risk' + path);
    expect(result.status).toBe(status);
    expect(result.mediaType.split(';')[0]).toBe(mediaType);
    expect(result.cache).toBe('no-store');
    return result.body;
  };

  const status = await read('/status', 200);
  const runId = status.last_success.run_id;
  expect([availableRun, withdrawnRun]).toContain(runId);
  const available = runId === availableRun;
  expect(status.available).toBe(available);
  const run = await read('/runs/' + runId, 200);
  expect(run.run_id).toBe(runId);
  expect(run.eligible_for_current).toBe(available);

  for (const horizon of [24, 48, 168]) {
    let path = '/forecasts?horizon_hours=' + horizon;
    if (!available) {
      const rejected = await read(path, 503);
      expect(rejected.error.code).toBe('release_withdrawn');
      path += '&run_id=' + runId;
    }
    const collection = await read(path, 200, 'application/geo+json');
    expect(collection.metadata.run_id).toBe(runId);
    expect(collection.metadata.historical).toBe(!available);
    expect(collection.metadata.horizon_hours).toBe(horizon);
    expect(collection.features).toHaveLength(9);
  }
});
