import { expect, test } from '@playwright/test';
import type { AxiosInstance } from 'axios';
import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createServer } from 'vite';
import type { RiskBounds, RiskForecastCollection } from '../../src/features/risk/api/risk-reader';

const base = process.env.P54_PUBLICATION_URL;
const expectedRun = process.env.P54_EXPECTED_RUN_ID;
const area = process.env.P54_PUBLICATION_BBOX;
const clock = process.env.P54_PUBLICATION_CLOCK;

function publicationTarget() {
  if (!base || !URL.canParse(base)) throw new Error('P54_PUBLICATION_URL requires a valid public API base URL.');
  const url = new URL(base);
  const loopback = ['localhost', '[::1]'].includes(url.hostname) || /^127\.\d+\.\d+\.\d+$/.test(url.hostname);
  if (url.username || url.password || url.search || url.hash || /\/api\/v1(?:\/|$)/.test(url.pathname)
    || !(url.protocol === 'https:' || (loopback && url.protocol === 'http:'))) {
    throw new Error('Use an HTTPS API base without credentials, query, fragment or /api/v1. HTTP is supported on loopback.');
  }
  if (clock !== undefined && (!loopback || !Number.isFinite(Date.parse(clock)))) {
    throw new Error('P54_PUBLICATION_CLOCK is only supported with a valid time on the loopback rehearsal.');
  }
  if (!expectedRun || !/^[a-f0-9]{64}$/.test(expectedRun)) throw new Error('P54_EXPECTED_RUN_ID requires a SHA-256 run ID.');
  const parts = area?.split(',').map(value => value.trim());
  if (!parts || parts.length !== 4 || parts.some(value => !value || !Number.isFinite(Number(value)))) {
    throw new Error('P54_PUBLICATION_BBOX requires four coordinates: west,south,east,north.');
  }
  const [west, south, east, north] = parts.map(Number);
  if (!(west >= -180 && west < east && east <= 180 && south >= -90 && south < north && north <= 90)) {
    throw new Error('P54_PUBLICATION_BBOX must describe an ordered WGS84 rectangle.');
  }
  return { url: url.href.replace(/\/$/, ''), runId: expectedRun, bbox: [west, south, east, north] as const, loopback };
}

type Geometry = RiskForecastCollection['features'][number]['geometry'];

function intersectsArea(geometry: Geometry, [west, south, east, north]: RiskBounds) {
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  const x = (west + east) / 2;
  const y = (south + north) / 2;
  return polygons.some(polygon => {
    let containsCenter = false;
    for (const ring of polygon) {
      for (let i = 1; i < ring.length; i++) {
        const [x1, y1] = ring[i - 1];
        const [x2, y2] = ring[i];
        if ((y1 > y) !== (y2 > y) && x < x1 + (x2 - x1) * (y - y1) / (y2 - y1)) containsCenter = !containsCenter;
        let entry = 0;
        let exit = 1;
        for (const [start, end, min, max] of [[x1, x2, west, east], [y1, y2, south, north]]) {
          if (start === end) {
            if (start < min || start > max) { exit = -1; break; }
          } else {
            const first = (min - start) / (end - start);
            const last = (max - start) / (end - start);
            entry = Math.max(entry, Math.min(first, last));
            exit = Math.min(exit, Math.max(first, last));
          }
        }
        if (entry <= exit) return true;
      }
    }
    return containsCenter;
  });
}

test('the current publication serves the nominated run and grid at all three horizons', async () => {
  test.skip([base, expectedRun, area, clock].every(value => value === undefined), 'Requires the nominated target, run and bounding box.');
  const info = test.info();
  const { url, runId, bbox, loopback } = publicationTarget();
  const root = resolve(import.meta.dirname, '../..');
  const vite = await createServer({
    root, configFile: false, envDir: false, resolve: { alias: { '@': resolve(root, 'src') } },
    define: { 'import.meta.env.VITE_API_BASE_URL': JSON.stringify(url) },
    server: { middlewareMode: true, ws: false, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true },
  });
  const reads: { route: string; status: number; mediaType: string; cacheControl: string }[] = [];
  const horizons: { hours: number; cells: number; pages: number; gridVersion: string; gridSha256: string; modelVersion: string; releaseRevision: number }[] = [];
  let step = 'initial status';
  const wallClock = Date.now;
  const startedAt = new Date().toISOString();
  try {
    const { apiClient } = await vite.ssrLoadModule('/src/core/lib/api-client.ts') as { apiClient: AxiosInstance };
    const reader = await vite.ssrLoadModule('/src/features/risk/api/risk-reader.ts') as typeof import('../../src/features/risk/api/risk-reader');
    Object.assign(apiClient.defaults, { adapter: 'http', proxy: false, maxRedirects: 0, withCredentials: false });
    apiClient.interceptors.request.use(config => {
      if (config.method !== 'get' || !apiClient.getUri(config).startsWith(url + '/api/v1/risk/')
        || config.auth || config.headers.has('Authorization') || config.headers.has('Cookie')) {
        throw new Error('Only anonymous GET requests to the selected risk API are permitted.');
      }
      return config;
    });
    apiClient.interceptors.response.use(response => {
      reads.push({ route: response.config.url!, status: response.status, mediaType: String(response.headers['content-type']),
        cacheControl: String(response.headers['cache-control']) });
      return response;
    });
    if (clock) Date.now = () => Date.parse(clock);
    const initial = await reader.readRiskStatus();
    expect(initial, step).toMatchObject({ available: true, last_success: { run_id: runId }, coverage: { complete: true } });
    step = 'run eligibility';
    const run = await reader.readRiskRun(runId);
    expect(run, step).toMatchObject({
      eligible_for_current: true, status: 'completed', deployment_scope: initial.deployment_scope,
      profile_version: initial.last_success!.profile_version, risk_issued_at: initial.last_success!.slot,
      publication: { is_current: true, withdrawn: false, superseded: false },
    });
    for (const hours of [24, 48, 168] as const) {
      step = 'current forecast for ' + hours + 'h';
      const start = reads.length;
      const collection = await reader.readRiskForecasts({ mode: 'current', horizonHours: hours, bbox, limit: loopback ? 5 : 100 });
      expect(collection.metadata, step).toMatchObject({
        historical: false, run_id: runId, grid_version: run.grid_version, profile_version: run.profile_version,
        deployment_scope: run.deployment_scope, risk_issued_at: run.risk_issued_at, horizon_hours: hours,
      });
      expect(collection.headChanged, step).toBe(false);
      expect(collection.features.length, step).toBeGreaterThan(0);
      const models = run.provenance.models.filter(model => model.horizon_hours === hours);
      expect(models, step).toHaveLength(1);
      const [{ model_version, release_revision }] = models;
      expect(collection.features.every(cell => cell.properties.model_version === model_version
        && cell.properties.release_revision === release_revision && intersectsArea(cell.geometry, bbox)), step).toBe(true);
      const grid = collection.features.map(cell => [cell.id, cell.geometry] as const).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
      const gridSha256 = createHash('sha256').update(JSON.stringify(grid)).digest('hex');
      if (horizons.length) expect(gridSha256, step + ': cell IDs and geometries').toBe(horizons[0].gridSha256);
      horizons.push({ hours, cells: grid.length, pages: reads.slice(start).filter(read => read.route.endsWith('/forecasts')).length,
        gridVersion: run.grid_version, gridSha256, modelVersion: model_version, releaseRevision: release_revision });
    }
    step = 'final status';
    const final = await reader.readRiskStatus();
    expect(final, step).toMatchObject({ available: true, deployment_scope: run.deployment_scope,
      last_success: { run_id: runId, profile_version: run.profile_version, slot: run.risk_issued_at } });
    step = 'complete';
  } catch (cause) {
    throw new Error('Publication verification failed at ' + step, { cause });
  } finally {
    Date.now = wallClock;
    await vite.close();
    const path = info.outputPath('publication-check.json');
    const report = { passed: step === 'complete', step, startedAt, finishedAt: new Date().toISOString(),
      baseUrl: url, expectedRunId: runId, bbox, rehearsalClock: clock, horizons, reads };
    await writeFile(path, JSON.stringify(report, null, 2) + '\n');
    await info.attach('publication-check', { path, contentType: 'application/json' });
  }
});
