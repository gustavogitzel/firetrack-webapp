import { z } from 'zod';

export const riskHorizonSchema = z.literal([24, 48, 168]);
export const riskClassSchema = z.enum(['low', 'moderate', 'high', 'critical']);
export type RiskHorizon = z.infer<typeof riskHorizonSchema>;
export type RiskClass = z.infer<typeof riskClassSchema>;

const instant = z.iso.datetime();
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const identifier = z.string().min(1).refine(value => value.trim() === value && value !== 'latest');
const publicCode = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);
const count = z.int().nonnegative();
const revision = z.int().positive();
const scoreKind = z.literal('ranking_score');
const hour = 3_600_000;

const freshness = z.object({
  state: z.enum(['fresh', 'stale', 'expired']),
  age_seconds: z.number().nonnegative(),
  expires_at: instant,
  next_expected_update: instant,
}).refine(value => {
  if (value.age_seconds >= 24 * 3600) return value.state === 'expired';
  if (value.age_seconds > 13 * 3600) return value.state === 'stale';
  return value.state === 'fresh';
}, 'Inconsistent freshness state');

function matchesIssueTime(value: z.infer<typeof freshness>, issuedAt: string) {
  const issued = Date.parse(issuedAt);
  return Date.parse(value.expires_at) === issued + 24 * hour
    && Date.parse(value.next_expected_update) === issued + 12 * hour;
}

const coverage = z.object({
  complete: z.boolean(),
  expected_cells: count,
  horizons: z.array(z.object({ horizon_hours: riskHorizonSchema, cells: count })),
}).refine(value => {
  const unique = new Set(value.horizons.map(row => row.horizon_hours));
  return unique.size === value.horizons.length && (!value.complete || (
    unique.size === 3 && value.expected_cells > 0 && value.horizons.every(row => row.cells === value.expected_cells)
  ));
}, 'Inconsistent horizon coverage');

const validity = z.object({
  horizon_hours: riskHorizonSchema,
  valid_from: instant,
  valid_to: instant,
  freshness,
}).refine(value => Date.parse(value.valid_to) - Date.parse(value.valid_from) === value.horizon_hours * hour
  && matchesIssueTime(value.freshness, value.valid_from), 'Inconsistent forecast window');

const publication = z.object({
  is_current: z.boolean(),
  superseded: z.boolean(),
  withdrawn: z.boolean(),
  authority_reasons: z.array(publicCode),
}).refine(value => value.withdrawn === (value.authority_reasons.length > 0)
  && !(value.is_current && value.superseded), 'Inconsistent publication');

const metadata = validity.safeExtend({
  run_id: digest,
  profile_version: identifier,
  deployment_scope: identifier,
  grid_version: identifier,
  risk_issued_at: instant,
  historical: z.boolean(),
  publication,
  coverage,
  attribution: z.object({
    name: z.literal('Open-Meteo'),
    url: z.literal('https://open-meteo.com/'),
    license: z.literal('CC BY 4.0'),
    license_url: z.literal('https://creativecommons.org/licenses/by/4.0/'),
  }),
  limitations: z.array(z.string().min(1)).min(1),
}).refine(value => value.risk_issued_at === value.valid_from, 'Window must start at the issue time');

const position = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);
const ring = z.array(position).min(4).refine(points => {
  if (points.length < 4) return false;
  const [first, last] = [points[0], points[points.length - 1]];
  if (first[0] !== last[0] || first[1] !== last[1]) return false;
  let area = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const [x, y] = points[i];
    const [nextX, nextY] = points[i + 1];
    area += (x - first[0]) * (nextY - first[1]) - (nextX - first[0]) * (y - first[1]);
  }
  return area !== 0;
}, 'Expected a closed linear ring with nonzero area');
const polygon = z.array(ring).min(1);
const geometry = z.discriminatedUnion('type', [
  z.object({ type: z.literal('Polygon'), coordinates: polygon }),
  z.object({ type: z.literal('MultiPolygon'), coordinates: z.array(polygon).min(1) }),
]);

const feature = z.object({
  type: z.literal('Feature'),
  id: identifier,
  geometry,
  properties: z.object({
    cell_id: identifier,
    grid_version: identifier,
    horizon_hours: riskHorizonSchema,
    score: z.number(),
    score_kind: scoreKind,
    class_label: riskClassSchema,
    risk_class: riskClassSchema,
    risk_issued_at: instant,
    valid_from: instant,
    valid_to: instant,
    model_version: digest,
    release_revision: revision,
    quality: z.object({ has_flags: z.boolean(), flags: z.array(z.string().min(1)) })
      .refine(value => value.has_flags || value.flags.length === 0, 'Inconsistent quality flags'),
  }),
}).refine(({ id, properties }) => id === properties.cell_id && properties.class_label === properties.risk_class,
  'Inconsistent cell identity or risk class');

export const riskForecastPageSchema = z.object({
  type: z.literal('FeatureCollection'),
  features: z.array(feature),
  metadata: metadata.safeExtend({
    pagination: z.object({
      limit: z.int().min(1).max(1000),
      returned: count,
      next_cursor: z.string().min(1).max(4096).nullable(),
    }),
  }),
}).refine(({ features, metadata: page }) => {
  const { returned, limit, next_cursor } = page.pagination;
  return returned === features.length && returned <= limit && (returned > 0 || next_cursor === null);
}, 'Inconsistent pagination').refine(({ features, metadata: page }) =>
  features.every(({ properties }) => properties.grid_version === page.grid_version
    && properties.horizon_hours === page.horizon_hours && properties.risk_issued_at === page.risk_issued_at
    && properties.valid_from === page.valid_from && properties.valid_to === page.valid_to),
'Cells must belong to the forecast grid and window');
export type RiskForecastPage = z.infer<typeof riskForecastPageSchema>;

export const riskStatusSchema = z.object({
  available: z.boolean(),
  deployment_scope: identifier.nullable(),
  reason: publicCode.nullable(),
  reasons: z.array(publicCode),
  last_success: z.object({
    run_id: digest, profile_version: identifier, slot: instant, finished_at: instant.nullable(), coverage, freshness,
  }).nullable(),
  last_failure: z.object({
    run_id: digest.nullable(), slot: instant, finished_at: instant.nullable(),
    status: z.enum(['failed', 'cancelled', 'rejected']), reason: publicCode,
  }).nullable(),
  slot: instant.nullable(),
  coverage,
  age_seconds: z.number().nonnegative().nullable(),
  freshness: freshness.nullable(),
  next_expected_update: instant.nullable(),
}).refine(status => {
  if (status.available !== (status.reasons.length === 0) || status.reason !== (status.reasons[0] ?? null)) return false;
  const head = status.last_success;
  if (!head) return !status.available && status.slot === null && status.freshness === null
    && status.age_seconds === null && status.next_expected_update === null && !status.coverage.complete;
  return status.deployment_scope !== null && status.slot === head.slot && status.freshness !== null
    && matchesIssueTime(status.freshness, head.slot) && matchesIssueTime(head.freshness, head.slot)
    && status.freshness.age_seconds === head.freshness.age_seconds && status.age_seconds === head.freshness.age_seconds
    && status.next_expected_update === head.freshness.next_expected_update
    && status.coverage.complete === head.coverage.complete && status.coverage.expected_cells === head.coverage.expected_cells
    && (!status.available || (status.coverage.complete && status.freshness.state !== 'expired'));
}, 'Inconsistent publication status');
export type RiskStatus = z.infer<typeof riskStatusSchema>;

const provenance = z.object({
  profile_sha256: digest,
  feature_semantics_sha256: digest.nullable(),
  serving_semantics_sha256: digest.nullable(),
  observation_cutoff_at: instant,
  runtime: z.object({
    code_sha256: digest.nullable(), image_sha256: digest.nullable(),
    lock_sha256: digest.nullable(), runtime_sha256: digest.nullable(),
  }),
  models: z.array(z.object({
    horizon_hours: riskHorizonSchema, model_version: digest, release_revision: revision, score_kind: scoreKind,
  })),
  qualification: z.object({
    qualification_id: identifier.nullable(), protocol_sha256: digest.nullable(), report_sha256: digest.nullable(),
  }),
  input_snapshots: z.array(z.object({ snapshot_id: digest, manifest_sha256: digest })),
});

export const riskRunSchema = metadata.safeExtend({
  historical: z.literal(true),
  horizon_hours: z.literal(24),
  status: z.enum(['admitted', 'running', 'failed', 'cancelled', 'rejected', 'completed', 'superseded']),
  eligible_for_current: z.boolean(),
  finished_at: instant.nullable(),
  validity: z.array(validity).length(3),
  provenance,
}).refine(run => new Set(run.validity.map(window => window.horizon_hours)).size === 3
  && run.validity.every(window => window.valid_from === run.risk_issued_at
    && window.freshness.age_seconds === run.freshness.age_seconds),
'Inconsistent run validity').refine(run => run.eligible_for_current === (
  run.status === 'completed' && run.coverage.complete && run.publication.is_current
  && !run.publication.withdrawn && run.freshness.state !== 'expired'
), 'Inconsistent run eligibility');
export type RiskRun = z.infer<typeof riskRunSchema>;

export const riskErrorSchema = z.object({
  error: z.object({ code: publicCode, message: z.string().min(1), next_expected_update: instant.optional() }),
});
