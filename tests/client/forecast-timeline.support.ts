import type { Page, Route } from '@playwright/test';
import type { RiskForecastPage } from '../../src/features/risk/schemas/risk.schema';
import available from '../fixtures/risk/status-current.json' with { type: 'json' };
import withdrawn from '../fixtures/risk/status-unavailable.json' with { type: 'json' };
import failure from '../fixtures/risk/forecasts-unavailable.json' with { type: 'json' };
import day from '../fixtures/risk/forecasts-24.json' with { type: 'json' };
import twoDays from '../fixtures/risk/forecasts-48.json' with { type: 'json' };
import week from '../fixtures/risk/forecasts-168.json' with { type: 'json' };
import archived from '../fixtures/risk/forecasts-historical-24.json' with { type: 'json' };
import currentRun from '../fixtures/risk/run-current.json' with { type: 'json' };
import archivedRun from '../fixtures/risk/run-withdrawn.json' with { type: 'json' };

export const horizons = { 24: day, 48: twoDays, 168: week };
export const archivedId = archived.metadata.run_id;
export const replacementId = 'a'.repeat(64);

function nextIssuance<T>(body: T): T {
  return JSON.parse(JSON.stringify(body), (key, value) => {
    if (key === 'run_id') return replacementId;
    if (typeof value === 'string' && /^2027-03-\d{2}T/.test(value)) {
      return new Date(Date.parse(value) + 12 * 3_600_000).toISOString().replace('.000Z', 'Z');
    }
    return value;
  });
}

function historicalPage(horizon: keyof typeof horizons) {
  const body = structuredClone(archived);
  const window = archivedRun.validity.find(row => row.horizon_hours === horizon)!;
  const model = archivedRun.provenance.models.find(row => row.horizon_hours === horizon)!;
  Object.assign(body.metadata, window);
  for (const { properties } of body.features) {
    Object.assign(properties, { horizon_hours: horizon, valid_to: window.valid_to, model_version: model.model_version });
  }
  return body;
}

function respond(route: Route, body: unknown, http = 200) {
  const geo = http === 200 && new URL(route.request().url()).pathname.endsWith('/forecasts');
  return route.fulfill({
    status: http, contentType: geo ? 'application/geo+json' : 'application/json',
    headers: { 'Cache-Control': 'no-store' }, body: JSON.stringify(body),
  });
}

export async function serveTimeline(page: Page, scenario: 'available' | 'withdrawn' | 'stale' = 'available') {
  const requests: URL[] = [];
  let rotated = false;
  function current<T>(value: T): T {
    if (rotated) return nextIssuance(value);
    if (scenario !== 'stale') return structuredClone(value);
    return JSON.parse(JSON.stringify(value), (key, item) => {
      if (key === 'state' && item === 'fresh') return 'stale';
      return key === 'age_seconds' ? 14 * 3_600 + 60 : item;
    });
  }
  await page.route('**/api/v1/risk/**', route => {
    const url = new URL(route.request().url());
    requests.push(url);
    const missing = { error: { code: 'run_not_found', message: 'Emissão desconhecida.' } };
    if (url.pathname.endsWith('/status')) {
      return respond(route, scenario === 'withdrawn' ? withdrawn : current(available));
    }
    if (url.pathname.includes('/runs/')) {
      const id = url.pathname.split('/').at(-1);
      if (id === archivedId) return respond(route, archivedRun);
      if (id === day.metadata.run_id) return respond(route, currentRun);
      if (id === replacementId && rotated) return respond(route, nextIssuance(currentRun));
      return respond(route, missing, 404);
    }
    const horizon = Number(url.searchParams.get('horizon_hours')) as keyof typeof horizons;
    const id = url.searchParams.get('run_id');
    if (id && id !== archivedId && id !== day.metadata.run_id && !(rotated && id === replacementId)) {
      return respond(route, missing, 404);
    }
    if (scenario === 'withdrawn' && !id) return respond(route, failure, 503);
    const fixture = id === archivedId ? historicalPage(horizon) : horizons[horizon];
    const body = !id || id === replacementId ? current(fixture) : structuredClone(fixture);
    body.metadata.historical = Boolean(id);
    body.features[0].properties.quality = { has_flags: true, flags: [] };
    const quality: RiskForecastPage['features'][number]['properties']['quality'] = body.features[4].properties.quality;
    quality.has_flags = true;
    quality.flags.push('weather_missing');
    return respond(route, body);
  });
  return { requests, rotate: () => { rotated = true; } };
}
