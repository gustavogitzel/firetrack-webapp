import { expect, test } from '@playwright/test';
import { riskErrorSchema, riskForecastPageSchema, riskRunSchema, riskStatusSchema } from '../../src/features/risk/schemas/risk.schema';
import page24 from '../fixtures/risk/forecasts-24.json' with { type: 'json' };
import page48 from '../fixtures/risk/forecasts-48.json' with { type: 'json' };
import page168 from '../fixtures/risk/forecasts-168.json' with { type: 'json' };
import historical from '../fixtures/risk/forecasts-historical-24.json' with { type: 'json' };
import withdrawnError from '../fixtures/risk/forecasts-unavailable.json' with { type: 'json' };
import status from '../fixtures/risk/status-current.json' with { type: 'json' };
import unavailable from '../fixtures/risk/status-unavailable.json' with { type: 'json' };
import run from '../fixtures/risk/run-current.json' with { type: 'json' };
import withdrawn from '../fixtures/risk/run-withdrawn.json' with { type: 'json' };

test('the wire schemas preserve all public fields from the nine captured bodies', () => {
  for (const page of [page24, page48, page168, historical]) expect(riskForecastPageSchema.parse(page)).toEqual(page);
  for (const body of [status, unavailable]) expect(riskStatusSchema.parse(body)).toEqual(body);
  for (const body of [run, withdrawn]) expect(riskRunSchema.parse(body)).toEqual(body);
  expect(riskErrorSchema.parse(withdrawnError)).toEqual(withdrawnError);
});

test('status allows an empty head, early failure and nullable timestamps', () => {
  const body = {
    ...status, available: false, deployment_scope: null, reason: 'deployment_unconfigured',
    reasons: ['deployment_unconfigured'], last_success: null, slot: null, age_seconds: null,
    freshness: null, next_expected_update: null, coverage: { complete: false, expected_cells: 0, horizons: [] },
  };
  expect(riskStatusSchema.parse(body)).toEqual(body);
  expect(riskStatusSchema.safeParse({ ...body, available: true }).success).toBe(false);
  const last_failure = { run_id: null, slot: status.slot, finished_at: null, status: 'failed', reason: 'input_unavailable' };
  expect(riskStatusSchema.safeParse({ ...status, last_failure }).success).toBe(true);
});

function withGeometry(geometry: unknown) {
  const first = { ...page24.features[0], geometry };
  return { ...page24, features: [first, ...page24.features.slice(1)] };
}

test('the geometry contract validates closed WGS84 rings while preserving holes and multipolygons', () => {
  const outer = [[-4, -4], [4, -4], [4, 4], [-4, 4], [-4, -4]];
  const hole = [[0, 0], [0, 1], [1, 1], [0, 0]];
  const second = [[7, 7], [8, 7], [8, 8], [7, 7]];
  for (const geometry of [
    { type: 'Polygon', coordinates: [outer, hole] },
    { type: 'MultiPolygon', coordinates: [[outer, hole], [second]] },
  ]) expect(riskForecastPageSchema.parse(withGeometry(geometry)).features[0].geometry).toEqual(geometry);
  for (const coordinates of [
    [], [[]], [outer.slice(0, -1)], [[[0, 0], [1, 0], [2, 0], [0, 0]]],
    [[[0, 0], [181, 0], [0, 1], [0, 0]]], [[[0, 0], [1, 91], [0, 1], [0, 0]]],
  ]) expect(riskForecastPageSchema.safeParse(withGeometry({ type: 'Polygon', coordinates })).success).toBe(false);
  expect(riskForecastPageSchema.safeParse(withGeometry({ type: 'Point', coordinates: [0, 0] })).success).toBe(false);
});

test('invalid cells, times, coverage and pagination cannot be read as a valid forecast page', () => {
  const { metadata, features } = page24;
  const first = features[0];
  for (const changes of [
    { cell_id: 'wrong' }, { class_label: 'medium' }, { risk_class: 'low' }, { grid_version: 'wrong' },
    { horizon_hours: 48 }, { valid_from: page48.metadata.valid_to }, { model_version: 'invalid' },
    { score_kind: 'probability' }, { score: Infinity }, { quality: { has_flags: false, flags: ['weather_missing'] } },
  ]) {
    const changed = { ...first, properties: { ...first.properties, ...changes } };
    expect(riskForecastPageSchema.safeParse({ ...page24, features: [changed, ...features.slice(1)] }).success).toBe(false);
  }
  for (const changes of [
    { pagination: { ...metadata.pagination, returned: 10 } }, { valid_to: page48.metadata.valid_to },
    { freshness: { ...metadata.freshness, expires_at: page48.metadata.valid_to } },
    { coverage: { ...metadata.coverage, horizons: [] } },
  ]) expect(riskForecastPageSchema.safeParse({ ...page24, metadata: { ...metadata, ...changes } }).success).toBe(false);
  const empty = { ...page24, features: [], metadata: { ...metadata, pagination: { ...metadata.pagination, returned: 0 } } };
  expect(riskForecastPageSchema.parse(empty)).toEqual(empty);
  const flagged = { ...first, properties: { ...first.properties, quality: { has_flags: true, flags: [] } } };
  expect(riskForecastPageSchema.safeParse({ ...page24, features: [flagged, ...features.slice(1)] }).success).toBe(true);
});

test('run metadata accepts unfinished operations and rejects contradictory authority or windows', () => {
  const incomplete = {
    ...run, status: 'running', finished_at: null, eligible_for_current: false,
    coverage: { ...run.coverage, complete: false, horizons: [] },
    publication: { is_current: false, superseded: false, withdrawn: true, authority_reasons: ['publication_incomplete'] },
    provenance: { ...run.provenance, feature_semantics_sha256: null, serving_semantics_sha256: null,
      models: [], input_snapshots: [], qualification: { qualification_id: null, protocol_sha256: null, report_sha256: null },
      runtime: { code_sha256: null, lock_sha256: null, runtime_sha256: null, image_sha256: null } },
  };
  expect(riskRunSchema.parse(incomplete)).toEqual(incomplete);
  expect(riskRunSchema.safeParse({ ...withdrawn, eligible_for_current: true }).success).toBe(false);
  expect(riskRunSchema.safeParse({ ...run, validity: [run.validity[0], run.validity[0], run.validity[2]] }).success).toBe(false);
  expect(riskErrorSchema.safeParse({ error: { code: 'release_withdrawn', message: 4 } }).success).toBe(false);
});
