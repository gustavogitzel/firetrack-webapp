import { riskClassSchema, riskForecastPageSchema, riskHorizonSchema } from '../schemas/risk.schema';
import type { RiskClass, RiskForecastPage, RiskHorizon, RiskStatus } from '../schemas/risk.schema';
import { invalidResponse, readRiskResponse, readRiskStatus, RiskReadError, validateRunId } from './risk-http';

export { readRiskRun, readRiskStatus, RiskReadError } from './risk-http';

export type RiskBounds = readonly [west: number, south: number, east: number, north: number];
export type RiskForecastSelection = {
  horizonHours: RiskHorizon;
  bbox?: RiskBounds;
  regionId?: string;
  classLabel?: RiskClass;
  limit?: number;
} & ({ mode: 'current'; runId?: never } | { mode: 'historical'; runId: string });

type Metadata = Omit<RiskForecastPage['metadata'], 'pagination'>;
type Feature = RiskForecastPage['features'][number];

export type RiskForecastCollection = {
  type: 'FeatureCollection';
  features: Feature[];
  metadata: Metadata;
  headChanged: boolean;
};

function invalidRequest(): never {
  throw new RiskReadError('invalid-request', 'invalid_contract');
}

function boundsForRequest(bbox?: RiskBounds): (RiskBounds | undefined)[] {
  if (bbox === undefined) return [undefined];
  if (!Array.isArray(bbox) || bbox.length !== 4 || !bbox.every(Number.isFinite)) invalidRequest();
  const [west, south, east, north] = bbox;
  if (west < -180 || west > 180 || east < -180 || east > 180 || south < -90 || north > 90 || south >= north) {
    invalidRequest();
  }
  if (west < east) return [[west, south, east, north]];
  if (west === east || (west === 180 && east === -180)) invalidRequest();
  const parts: RiskBounds[] = [];
  if (west < 180) parts.push([west, south, 180, north]);
  if (east > -180) parts.push([-180, south, east, north]);
  return parts;
}

function validateSelection(selection: RiskForecastSelection) {
  if (!riskHorizonSchema.safeParse(selection.horizonHours).success) invalidRequest();
  if (selection.mode === 'historical') validateRunId(selection.runId);
  else if (selection.mode !== 'current' || selection.runId !== undefined) invalidRequest();
  if (selection.classLabel !== undefined && !riskClassSchema.safeParse(selection.classLabel).success) {
    invalidRequest();
  }
  const limit = selection.limit ?? 100;
  if (!Number.isInteger(limit) || limit < 1 || limit > 1000) invalidRequest();
  const region = selection.regionId;
  if (region !== undefined) {
    if (typeof region !== 'string' || !region || region.trim() !== region || region === 'latest') invalidRequest();
    const characters = Array.from(region);
    if (characters.length > 128 || characters.some(char => {
      const code = char.codePointAt(0)!;
      return code < 32 || code === 127 || (code >= 0xd800 && code <= 0xdfff);
    })) invalidRequest();
  }
}

function assertSameEmission(first: Metadata, next: Metadata) {
  if (first.run_id !== next.run_id || first.grid_version !== next.grid_version
    || first.profile_version !== next.profile_version || first.deployment_scope !== next.deployment_scope
    || first.risk_issued_at !== next.risk_issued_at || first.horizon_hours !== next.horizon_hours
    || first.valid_from !== next.valid_from || first.valid_to !== next.valid_to
    || first.coverage.expected_cells !== next.coverage.expected_cells) throw invalidResponse();
}

function expired(freshness: Metadata['freshness']) {
  return freshness.state === 'expired' || Date.now() >= Date.parse(freshness.expires_at);
}

function currentProblem(metadata: Metadata) {
  const { publication, freshness } = metadata;
  if (publication.withdrawn) return publication.authority_reasons[0] ?? 'release_withdrawn';
  if (expired(freshness)) return 'forecast_expired';
  if (!publication.is_current || publication.superseded) return 'publication_incomplete';
}

async function collectForecasts(
  selection: RiskForecastSelection, bounds: (RiskBounds | undefined)[], signal?: AbortSignal,
) {
  const cells = new Map<string, Feature>();
  let metadata: Metadata | undefined;
  let model: Feature['properties'] | undefined;
  for (const bbox of bounds) {
    const runId = selection.runId ?? metadata?.run_id;
    const cursors = new Set<string>();
    const cellIds = new Set<string>();
    let cursor: string | undefined;
    do {
      const page = await readRiskResponse('forecasts', riskForecastPageSchema, signal, {
        horizon_hours: selection.horizonHours, region_id: selection.regionId, class_label: selection.classLabel,
        bbox: bbox?.join(','), limit: selection.limit, cursor, run_id: runId,
      }, 'application/geo+json');
      const { pagination, ...current } = page.metadata;
      if (metadata) assertSameEmission(metadata, current);
      if (current.historical !== Boolean(runId || cursor) || current.horizon_hours !== selection.horizonHours
        || (runId && current.run_id !== runId) || pagination.limit !== (selection.limit ?? 100)
        || (cursor && !page.features.length)) throw invalidResponse();
      if (!current.coverage.complete) throw new RiskReadError('unavailable', 'publication_incomplete');
      if (selection.mode === 'current') {
        const problem = currentProblem(current);
        if (problem) return { metadata: current, features: [], problem };
      }
      for (const feature of page.features) {
        const { properties, id } = feature;
        if (cellIds.has(id)
          || (selection.classLabel !== undefined && properties.class_label !== selection.classLabel)
          || (model && (properties.model_version !== model.model_version
            || properties.release_revision !== model.release_revision))) throw invalidResponse();
        cellIds.add(id);
        model ??= properties;
        const overlap = cells.get(id);
        if (overlap && JSON.stringify(overlap) !== JSON.stringify(feature)) throw invalidResponse();
        cells.set(id, feature);
      }
      if (cells.size > current.coverage.expected_cells) throw invalidResponse();
      metadata = current;
      cursor = pagination.next_cursor ?? undefined;
      if (cursor && cursors.has(cursor)) throw invalidResponse();
      if (cursor) cursors.add(cursor);
    } while (cursor);
  }
  if (!metadata) throw invalidResponse();
  if (!selection.bbox && !selection.regionId && !selection.classLabel && cells.size !== metadata.coverage.expected_cells) {
    throw invalidResponse();
  }
  const features = Array.from(cells.values());
  return { metadata, features, problem: undefined };
}

function checkedHead(status: RiskStatus) {
  if (!status.available) {
    throw new RiskReadError('unavailable', status.reason ?? 'no_operational_publication', 200,
      status.next_expected_update ?? undefined);
  }
  if (!status.last_success || !status.freshness || !status.coverage.complete) throw invalidResponse();
  if (expired(status.freshness)) {
    throw new RiskReadError('unavailable', 'forecast_expired', 200, status.freshness.next_expected_update);
  }
  return { head: status.last_success, freshness: status.freshness };
}

export async function readRiskForecasts(
  filters: RiskForecastSelection, signal?: AbortSignal,
): Promise<RiskForecastCollection> {
  const selection = { ...filters };
  validateSelection(selection);
  const bounds = boundsForRequest(selection.bbox);
  for (let attempt = 0; attempt < 2; attempt++) {
    const { metadata, features, problem } = await collectForecasts(selection, bounds, signal);
    signal?.throwIfAborted();
    if (selection.mode === 'historical') return { type: 'FeatureCollection', metadata, features, headChanged: false };
    const status = await readRiskStatus(signal);
    signal?.throwIfAborted();
    const { head, freshness } = checkedHead(status);
    if (head.run_id !== metadata.run_id) continue;
    if (problem) throw new RiskReadError('unavailable', problem, undefined, freshness.next_expected_update);
    if (head.slot !== metadata.risk_issued_at || head.profile_version !== metadata.profile_version
      || status.deployment_scope !== metadata.deployment_scope || status.coverage.expected_cells !== metadata.coverage.expected_cells
      || freshness.expires_at !== metadata.freshness.expires_at) throw invalidResponse();
    return {
      type: 'FeatureCollection', features, metadata: { ...metadata, historical: false, freshness }, headChanged: attempt > 0,
    };
  }
  throw new RiskReadError('head-changed', 'head_changed');
}
