import { useQuery } from '@tanstack/react-query';
import { useAtomValue } from 'jotai';
import { z } from 'zod';
import { apiClient } from '@/core/lib/api-client';
import { env } from '@/core/config/env';
import { enableRiskForecastAtom } from '@/state/forecast.atoms';

const position = z.tuple([z.number(), z.number()]);
const evidence = z.object({
  contributions: z.object({
    thermal: z.number(), goes: z.number(), weather: z.number(), location: z.number(), calendar: z.number(),
  }),
  baseline_raw: z.number(),
  thermal_count: z.number().int().nonnegative(), satellites: z.number().int().nonnegative(),
  frp_max_mw: z.number().nullable(), goes_fire_pixels: z.number().int().nonnegative().nullable(),
  temperature_mean_c: z.number(), humidity_min_pct: z.number(), wind_max_kmh: z.number(), rain_mm: z.number(),
});
const feature = z.object({
  type: z.literal('Feature'),
  geometry: z.object({ type: z.literal('MultiPolygon'), coordinates: position.array().array().array() }),
  properties: z.object({
    uf: z.string().length(2), cell_no: z.number().int(), score: z.number().min(0).max(1),
    cell_count: z.number().int().positive(), selected: z.boolean(), state_top: z.boolean().default(true),
    marker: z.object({ type: z.literal('Point'), coordinates: position }),
    evidence: evidence.nullish(),
    municipality: z.string().nullish(), biome: z.string().nullish(),
  }),
});

const collection = z.object({
  type: z.literal('FeatureCollection'),
  metadata: z.object({
    run_id: z.string(), issued_at: z.iso.datetime({ offset: true }), generated_at: z.iso.datetime({ offset: true }),
    valid_to: z.iso.datetime({ offset: true }), threshold: z.number(), cell_count: z.number().int().positive(),
    model_version: z.string(), trial: z.boolean().default(false), training_outcome_end: z.iso.datetime({ offset: true }).nullish(),
    trial_threshold: z.number().min(0).max(1).nullish(), trial_at_issue: z.boolean().optional(), reconstructed: z.boolean().default(false),
  }),
  features: feature.array().min(27),
}).refine(({ features, metadata }) => {
  const leading = features.filter(f => f.properties.state_top);
  const states = new Set(leading.map(f => f.properties.uf));
  const cells = new Set(features.map(f => f.properties.uf + '/' + f.properties.cell_no));
  return leading.length === 27 && states.size === 27 && cells.size === features.length &&
    leading.reduce((sum, f) => sum + f.properties.cell_count, 0) === metadata.cell_count &&
    features.every(({ properties: p }) => states.has(p.uf) && (p.state_top || p.selected) &&
      p.selected === (p.score >= metadata.threshold));
});

export type NationalForecast = z.infer<typeof collection>;
export type StateForecast = z.infer<typeof feature>;

async function readForecast(trial: boolean, signal: AbortSignal, runId?: string | null) {
  const response = await apiClient.get('/api/v1/risk/local/national-24h', { signal, params: { trial: trial || undefined, run_id: runId || undefined } });
  const parsed = collection.parse(response.data);
  if ((runId && parsed.metadata.run_id !== runId) || parsed.metadata.trial !== trial || (trial && parsed.metadata.threshold !== parsed.metadata.trial_threshold)) {
    throw new Error('Cenário de previsão divergente.');
  }
  return parsed;
}

export function useLocalNationalForecast(runId?: string | null) {
  const preferUpdated = new URLSearchParams(window.location.search).get('corte') !== 'original';
  const requested = useAtomValue(enableRiskForecastAtom);
  const enabled = requested && env.VITE_RISK_FORECAST_ENABLED && env.VITE_LOCAL_NATIONAL_FORECAST;
  const query = useQuery({
    queryKey: ['risk', 'local', 'national-24h', runId ?? 'live', preferUpdated ? 'updated' : 'original'],
    enabled: enabled && runId !== null,
    queryFn: async ({ signal }) => {
      const original = await readForecast(false, signal, runId);
      if (!preferUpdated || original.metadata.trial_threshold == null) return original;
      return readForecast(true, signal, runId);
    },
    refetchInterval: runId === undefined ? 30_000 : false,
    retry: false,
  });
  const data = enabled && runId !== null && !query.isError && query.data && (runId || Date.parse(query.data.metadata.valid_to) > Date.now())
    ? query.data : undefined;
  return { enabled, data, pending: query.isPending };
}
