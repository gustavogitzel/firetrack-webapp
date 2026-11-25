import { expect, test } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import manifest from '../fixtures/risk/manifest.json' with { type: 'json' };
import forecasts24 from '../fixtures/risk/forecasts-24.json' with { type: 'json' };
import forecasts48 from '../fixtures/risk/forecasts-48.json' with { type: 'json' };
import forecasts168 from '../fixtures/risk/forecasts-168.json' with { type: 'json' };
import available from '../fixtures/risk/status-current.json' with { type: 'json' };
import current from '../fixtures/risk/run-current.json' with { type: 'json' };
import unavailable from '../fixtures/risk/status-unavailable.json' with { type: 'json' };
import rejected from '../fixtures/risk/forecasts-unavailable.json' with { type: 'json' };
import withdrawn from '../fixtures/risk/run-withdrawn.json' with { type: 'json' };
import historical from '../fixtures/risk/forecasts-historical-24.json' with { type: 'json' };

test('the synthetic corpus preserves the recorded public responses', async () => {
  expect(manifest.synthetic).toBe(true);
  const sources = manifest.sources.map((source) => source.file);
  const requiredCases = [
    'forecasts-24', 'forecasts-48', 'forecasts-168', 'status-current', 'run-current',
    'status-unavailable', 'forecasts-unavailable', 'run-withdrawn', 'forecasts-historical-24',
  ];
  expect(manifest.cases.map((entry) => entry.id).sort()).toEqual(requiredCases.sort());
  for (const entry of manifest.cases) {
    expect(sources).toContain(entry.source);
    expect(entry.cacheControl).toBe('no-store');
    expect(entry.file).toBe(`${entry.id}.json`);
    const bytes = await readFile(new URL(`../fixtures/risk/${entry.file}`, import.meta.url));
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(entry.sha256);
    const isForecast = entry.path.startsWith('/api/v1/risk/forecasts?');
    expect(entry.status).toBe(entry.id === 'forecasts-unavailable' ? 503 : 200);
    expect(entry.contentType).toBe(isForecast && entry.status === 200 ? 'application/geo+json' : 'application/json');
  }
});

const horizons = [[24, forecasts24], [48, forecasts48], [168, forecasts168]] as const;

for (const [horizon, collection] of horizons) {
  test(`the ${horizon}-hour forecast shares the eligible release and canonical grid`, () => {
    expect(available.available).toBe(true);
    expect(current.eligible_for_current).toBe(true);
    expect(current.run_id).toBe(available.last_success.run_id);
    expect(collection.type).toBe('FeatureCollection');
    const { metadata, features } = collection;
    expect(metadata.run_id).toBe(current.run_id);
    expect(metadata.historical).toBe(false);
    expect(metadata.grid_version).toBe(current.grid_version);
    expect(metadata.horizon_hours).toBe(horizon);
    expect(metadata.risk_issued_at).toBe(current.risk_issued_at);
    expect(metadata.valid_from).toBe(current.risk_issued_at);
    expect(Date.parse(metadata.valid_to) - Date.parse(metadata.valid_from)).toBe(horizon * 3_600_000);
    expect(metadata.pagination.returned).toBe(features.length);
    expect(metadata.pagination.next_cursor).toBeNull();
    expect(features).toHaveLength(9);
    expect(new Set(features.map((feature) => feature.id)).size).toBe(features.length);
    expect(features.map(({ id, geometry }) => ({ id, geometry })))
      .toEqual(forecasts24.features.map(({ id, geometry }) => ({ id, geometry })));
    for (const { id, geometry, properties } of features) {
      expect(['Polygon', 'MultiPolygon']).toContain(geometry.type);
      expect(properties.cell_id).toBe(id);
      expect(properties.grid_version).toBe(metadata.grid_version);
      expect(properties.horizon_hours).toBe(horizon);
      expect(properties.score_kind).toBe('ranking_score');
      expect(properties.class_label).toBe(properties.risk_class);
      expect(['low', 'moderate', 'high', 'critical']).toContain(properties.class_label);
    }
  });
}

test('a withdrawn release has a public error and an explicit historical forecast', () => {
  expect(unavailable.available).toBe(false);
  expect(rejected.error.code).toBe('release_withdrawn');
  expect(unavailable.reasons).toContain(rejected.error.code);
  expect(withdrawn.eligible_for_current).toBe(false);
  expect(withdrawn.publication.withdrawn).toBe(true);
  expect(historical.metadata.run_id).toBe(withdrawn.run_id);
  expect(historical.metadata.historical).toBe(true);
  expect(historical.metadata.publication.withdrawn).toBe(true);
  expect(historical.features).toHaveLength(9);
});
