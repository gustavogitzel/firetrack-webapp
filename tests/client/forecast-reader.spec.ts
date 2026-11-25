import { expect, test, type Page, type Route } from '@playwright/test';
import type { RiskForecastSelection } from '../../src/features/risk/api/risk-reader';
import current24 from '../fixtures/risk/forecasts-24.json' with { type: 'json' };
import current48 from '../fixtures/risk/forecasts-48.json' with { type: 'json' };
import archived from '../fixtures/risk/forecasts-historical-24.json' with { type: 'json' };
import status from '../fixtures/risk/status-current.json' with { type: 'json' };
import withdrawn from '../fixtures/risk/status-unavailable.json' with { type: 'json' };
import failure from '../fixtures/risk/forecasts-unavailable.json' with { type: 'json' };
import withdrawnRun from '../fixtures/risk/run-withdrawn.json' with { type: 'json' };
import currentRun from '../fixtures/risk/run-current.json' with { type: 'json' };

const current: RiskForecastSelection = { mode: 'current', horizonHours: 24 };
const filtered: RiskForecastSelection = {
  ...current, bbox: [0, 0, 1, 1], limit: 10, regionId: 'fixture-region', classLabel: 'critical',
};
const replacementId = 'a'.repeat(64);
const api = '**/api/v1/risk/**';

function shortlyBeforeExpiry<T>(value: T): T {
  return JSON.parse(JSON.stringify(value), (key, item) => {
    if (key === 'age_seconds') return 86_380;
    if (key === 'state' && item === 'fresh') return 'stale';
    return item;
  });
}

function respond(route: Route, body: unknown, statusCode = 200) {
  const geo = statusCode === 200 && new URL(route.request().url()).pathname.endsWith('/forecasts');
  return route.fulfill({
    status: statusCode, contentType: geo ? 'application/geo+json' : 'application/json',
    headers: { 'Cache-Control': 'no-store' }, body: JSON.stringify(body),
  });
}

function forecastPage(from: number, to: number, next: string | null, historical = false) {
  const page = structuredClone(current24);
  page.features = page.features.slice(from, to);
  page.metadata.historical = historical;
  return {
    ...page,
    metadata: { ...page.metadata, pagination: { limit: 10, returned: page.features.length, next_cursor: next } },
  };
}

async function load(page: Page, selection: RiskForecastSelection = current) {
  return page.evaluate(async (selection) => {
    const { readRiskForecasts } = await import('/src/features/risk/api/risk-reader.ts');
    try {
      const result = await readRiskForecasts(selection);
      return {
        ids: result.features.map((feature) => feature.id), runId: result.metadata.run_id,
        historical: result.metadata.historical, headChanged: result.headChanged,
      };
    } catch (error) {
      return { kind: error.kind, code: error.code, status: error.status };
    }
  }, selection);
}

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2027-03-01T00:01:00Z'));
  await page.goto('/tests/client/probe.html');
});

test('assembles short cursor pages in order with the original viewport and filters', async ({ page }) => {
  const requests: URL[] = [];
  await page.route(api, async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/status')) return respond(route, status);
    requests.push(url);
    const cursor = url.searchParams.get('cursor');
    return respond(route, cursor ? forecastPage(2, 9, null, true) : forecastPage(0, 2, 'next-a'));
  });
  expect(await load(page, filtered)).toMatchObject({
    ids: current24.features.map((feature) => feature.id), historical: false, headChanged: false,
  });
  expect(requests.map((url) => url.searchParams.get('cursor'))).toEqual([null, 'next-a']);
  expect(requests[0].searchParams.has('run_id')).toBe(false);
  for (const { searchParams } of requests) {
    expect(Object.fromEntries(searchParams)).toMatchObject({
      horizon_hours: '24', bbox: '0,0,1,1', limit: '10', region_id: 'fixture-region', class_label: 'critical',
    });
  }
});

test('retains the server collation of cell IDs across the page boundary', async ({ page }) => {
  const ids = ['1:0', '10:0', '1:23', '12:3'].map(suffix => current24.metadata.grid_version + ':' + suffix);
  await page.route(api, route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/status')) return respond(route, status);
    const next = url.searchParams.has('cursor');
    const body = forecastPage(next ? 2 : 0, next ? 4 : 2, next ? null : 'next-a', next);
    for (const [index, feature] of body.features.entries()) {
      feature.id = ids[(next ? 2 : 0) + index];
      feature.properties.cell_id = feature.id;
    }
    return respond(route, body);
  });
  expect(await load(page, filtered)).toMatchObject({ ids });
});

for (const fault of ['other run', 'repeated cursor', 'overlapping cells', 'invalid geometry', 'second page fails']) {
  test(`a partial collection is discarded on ${fault}`, async ({ page }) => {
    await page.route(api, async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith('/status')) return respond(route, status);
      if (!url.searchParams.has('cursor')) return respond(route, forecastPage(0, 2, 'next-a'));
      if (fault === 'second page fails') return respond(route, failure, 503);
      const body = forecastPage(fault === 'overlapping cells' ? 1 : 2, 9, fault === 'repeated cursor' ? 'next-a' : null, true);
      if (fault === 'other run') body.metadata.run_id = replacementId;
      if (fault === 'invalid geometry') body.features[0].geometry.coordinates = [];
      return respond(route, body);
    });
    const result = await load(page, filtered);
    expect(result.kind).toBe(fault === 'second page fails' ? 'unavailable' : 'invalid-response');
    expect(result.ids).toBeUndefined();
  });
}

test('restarts from the first page on a new head and only releases the verified collection', async ({ page }) => {
  const reads: string[] = [];
  await page.route(api, async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/status')) {
      const head = structuredClone(status);
      head.last_success.run_id = replacementId;
      return respond(route, head);
    }
    const body = structuredClone(current24);
    if (reads.length) body.metadata.run_id = replacementId;
    reads.push(body.metadata.run_id);
    return respond(route, body);
  });
  expect(await load(page)).toMatchObject({ runId: replacementId, headChanged: true });
  expect(reads).toEqual([current24.metadata.run_id, replacementId]);
});

test('a release withdrawn during the read fails its final eligibility check', async ({ page }) => {
  await page.route(api, (route) =>
    respond(route, route.request().url().endsWith('/status') ? withdrawn : current24));
  expect(await load(page)).toMatchObject({ kind: 'unavailable', code: 'release_withdrawn' });
});

test('a second head change terminates the reload without exposing either emission', async ({ page }) => {
  let round = 0;
  await page.route(api, route => {
    if (route.request().url().endsWith('/status')) {
      const head = structuredClone(status);
      head.last_success.run_id = round === 1 ? replacementId : 'b'.repeat(64);
      return respond(route, head);
    }
    const body = structuredClone(current24);
    if (round++) body.metadata.run_id = replacementId;
    return respond(route, body);
  });
  expect(await load(page)).toMatchObject({ kind: 'head-changed' });
  expect(round).toBe(2);
});

for (const change of ['withdrawn', 'expired']) {
  test(`loads the new head when an old continuation becomes ${change}`, async ({ page }) => {
    let attempt = 0;
    const cursors: (string | null)[] = [];
    const elapsed = change === 'expired' ? 86_400_000 : 43_200_000;
    const later = <T>(snapshot: T): T => JSON.parse(JSON.stringify(snapshot), (_key, value) =>
      typeof value === 'string' && value.startsWith('2027-03-') && value.endsWith('Z')
        ? new Date(Date.parse(value) + elapsed).toISOString().replace('.000Z', 'Z') : value);
    await page.route(api, async route => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith('/status')) {
        const head = later(status);
        head.last_success.run_id = replacementId;
        return respond(route, head);
      }
      const cursor = url.searchParams.get('cursor');
      cursors.push(cursor);
      if (!cursor && ++attempt === 1) return respond(route, forecastPage(0, 2, 'next-a'));
      if (cursor) {
        await page.clock.setFixedTime(new Date(Date.parse('2027-03-01T00:01:00Z') + elapsed));
        const continuation = forecastPage(2, 9, null, true);
        continuation.metadata.publication.is_current = false;
        continuation.metadata.publication.superseded = true;
        if (change === 'expired') {
          continuation.metadata.freshness.age_seconds = 86_460;
          continuation.metadata.freshness.state = 'expired';
        } else {
          continuation.metadata.publication.withdrawn = true;
          continuation.metadata.publication.authority_reasons.push('release_withdrawn');
        }
        return respond(route, continuation);
      }
      const updated = later(forecastPage(0, 9, null));
      updated.metadata.run_id = replacementId;
      return respond(route, updated);
    });
    expect(await load(page, filtered)).toMatchObject({ runId: replacementId, headChanged: true });
    expect(cursors).toEqual([null, 'next-a', null]);
  });
}

test('rejects incomplete global coverage even if the selected page has cells', async ({ page }) => {
  const body = structuredClone(current24);
  body.metadata.coverage.complete = false;
  body.metadata.coverage.horizons[0].cells--;
  await page.route(api, route => respond(route, body));
  const result = await load(page);
  expect(result.kind).toBe('unavailable');
  expect(result.ids).toBeUndefined();
});

test('an empty filtered viewport is a successful current collection', async ({ page }) => {
  await page.route(api, (route) =>
    respond(route, route.request().url().endsWith('/status') ? status : forecastPage(0, 0, null)));
  expect(await load(page, filtered)).toMatchObject({ ids: [], historical: false });
});

test('splits a viewport crossing the antimeridian, pins the second part and deduplicates its cells', async ({ page }) => {
  const paths: URL[] = [];
  await page.route(api, route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/status')) return respond(route, status);
    paths.push(url);
    const second = url.searchParams.get('bbox')?.startsWith('-180,');
    return respond(route, second ? forecastPage(0, 3, null, true) : forecastPage(0, 9, null));
  });
  expect(await load(page, { ...current, bbox: [0.005, -1, 0.004, 1], limit: 10 })).toMatchObject({
    ids: current24.features.map(feature => feature.id), historical: false,
  });
  expect(paths.map(url => url.searchParams.get('bbox'))).toEqual(['0.005,-1,180,1', '-180,-1,0.004,1']);
  expect(paths.map(url => url.searchParams.get('run_id'))).toEqual([null, current24.metadata.run_id]);
});

test('an explicitly selected historical run stays readable after expiration and withdrawal', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2027-04-01T00:00:00Z'));
  const paths: URL[] = [];
  await page.route(api, (route) => {
    paths.push(new URL(route.request().url()));
    return respond(route, archived);
  });
  expect(await load(page, { mode: 'historical', horizonHours: 24, runId: archived.metadata.run_id }))
    .toMatchObject({ runId: archived.metadata.run_id, historical: true });
  expect(paths).toHaveLength(1);
  expect(paths[0].searchParams.get('run_id')).toBe(archived.metadata.run_id);
});

for (const [http, code, kind] of [
  [404, 'run_not_found', 'not-found'], [422, 'invalid_contract', 'invalid-request'],
  [503, 'release_withdrawn', 'unavailable'], [500, 'internal_error', 'server'],
] as const) {
  test(`exposes the public ${http} read failure`, async ({ page }) => {
    await page.route(api, route => respond(route, { error: { code, message: 'Teste' } }, http));
    const result = await load(page, { mode: 'historical', horizonHours: 24, runId: archived.metadata.run_id });
    expect(result).toMatchObject({ status: http, kind, code });
  });
}

async function render(page: Page, horizonHours: 24 | 48 = 24, enabled = true) {
  await page.evaluate(async ({ horizonHours, enabled }) => {
    const probe = await import('/tests/client/hook-probe.ts');
    probe.render({ mode: 'current', horizonHours }, enabled);
  }, { horizonHours, enabled });
}

const output = (state: string, horizon: number | null, cells: number | null, code: string | null = null) =>
  JSON.stringify({ state, horizon, cells, code });

test('changing horizon aborts the old request and disabling removes the selection', async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.route(api, async route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/status')) return respond(route, status);
    if (url.searchParams.get('horizon_hours') === '48') return respond(route, current48);
    await gate;
    return respond(route, current24);
  });
  const pending = page.waitForRequest(request => request.url().includes('horizon_hours=24'));
  await render(page);
  await pending;
  const aborted = page.waitForEvent('requestfailed', request => request.url().includes('horizon_hours=24'));
  await render(page, 48);
  await aborted;
  release();
  await expect(page.locator('output')).toHaveText(output('ready', 48, 9));
  await render(page, 48, false);
  await expect(page.locator('output')).toHaveText(output('disabled', null, null));
});

test('a background withdrawal clears cached success and recovery rechecks the API', async ({ page }) => {
  let available = true;
  await page.route(api, route => {
    if (route.request().url().endsWith('/status')) return respond(route, available ? status : withdrawn);
    return available ? respond(route, current24) : respond(route, failure, 503);
  });
  const refresh = () => page.evaluate(async () => (await import('/tests/client/hook-probe.ts')).refresh());
  await render(page);
  await expect(page.locator('output')).toHaveText(output('ready', 24, 9));
  available = false;
  await refresh();
  await expect(page.locator('output')).toHaveText(output('error', null, null, 'release_withdrawn'));
  available = true;
  await refresh();
  await expect(page.locator('output')).toHaveText(output('ready', 24, 9));
});

test('a network failure after successful reading hides the previous current data', async ({ page }) => {
  let connected = true;
  await page.route(api, route => connected
    ? respond(route, route.request().url().endsWith('/status') ? status : current24)
    : route.abort('connectionreset'));
  await render(page);
  await expect(page.locator('output')).toHaveText(output('ready', 24, 9));
  connected = false;
  await page.evaluate(async () => (await import('/tests/client/hook-probe.ts')).refresh());
  await expect(page.locator('output')).toHaveText(output('error', null, null, 'network_error'));
});

test('status and run hooks distinguish a retired head from an explicitly selected history', async ({ page }) => {
  const reads: string[] = [];
  await page.route(api, route => {
    const path = new URL(route.request().url()).pathname;
    reads.push(path);
    return respond(route, path.endsWith('/status') ? withdrawn : withdrawnRun);
  });
  const select = (runId: string | null) => page.evaluate(async (runId) =>
    (await import('/tests/client/hook-probe.ts')).showPublication(runId), runId);
  await select(null);
  await expect(page.locator('output')).toHaveText(JSON.stringify({
    status: 'ready', available: false, run: 'disabled', historical: null, eligible: null, freshness: null, expiredWindows: null,
  }));
  expect(reads).toEqual(['/api/v1/risk/status']);
  await select(withdrawnRun.run_id);
  await expect(page.locator('output')).toHaveText(JSON.stringify({
    status: 'ready', available: false, run: 'ready', historical: true, eligible: false,
    freshness: withdrawnRun.freshness.state, expiredWindows: 0,
  }));
  expect(reads).toContain('/api/v1/risk/runs/' + withdrawnRun.run_id);
});

test('an open run history remains inspectable with expired validity and eligibility', async ({ page }) => {
  await page.clock.install({ time: new Date('2027-03-01T23:59:40Z') });
  await page.route(api, route => respond(route, shortlyBeforeExpiry(route.request().url().endsWith('/status') ? status : currentRun)));
  await page.evaluate(async (id) => (await import('/tests/client/hook-probe.ts')).showPublication(id), currentRun.run_id);
  await expect(page.locator('output')).toHaveText(JSON.stringify({
    status: 'ready', available: true, run: 'ready', historical: true, eligible: true, freshness: 'stale', expiredWindows: 0,
  }));
  await page.clock.fastForward(21_000);
  await expect(page.locator('output')).toHaveText(JSON.stringify({
    status: 'error', available: null, run: 'ready', historical: true, eligible: false, freshness: 'expired', expiredWindows: 3,
  }));
});

test('expiration clears a visible current collection even with the tab left open', async ({ page }) => {
  await page.clock.install({ time: new Date('2027-03-01T23:59:40Z') });
  await page.route(api, route => respond(route, shortlyBeforeExpiry(route.request().url().endsWith('/status') ? status : current24)));
  await render(page);
  await expect(page.locator('output')).toHaveText(output('ready', 24, 9));
  await page.clock.fastForward(21_000);
  await expect(page.locator('output')).toHaveText(output('error', null, null, 'forecast_expired'));
});
