import { useCallback, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { apiClient } from '@/core/lib/api-client';
import { HotspotPropertiesSchema } from '@/features/telemetry/schemas/telemetry.schema';
import type { NationalForecast } from './useLocalNationalForecast';

const endpoint = '/api/v1/risk/local/national-24h';
const instant = z.iso.datetime({ offset: true });
const catalog = z.object({
  prior_run_id: z.string().nullable(), prior_reconstruction_id: z.string().nullish(),
  issues: z.array(z.object({ run_id: z.string(), issued_at: instant, generated_at: instant, valid_to: instant,
    trial_threshold: z.number().nullable(), trial_at_issue: z.boolean(), reconstructed: z.boolean().default(false), training_outcome_end: instant.nullish() })),
});
const observation = z.object({
  type: z.literal('Feature'), geometry: z.object({ type: z.literal('Point'), coordinates: z.tuple([z.number(), z.number()]) }),
  properties: HotspotPropertiesSchema.extend({
    uf: z.string().nullable(), cell_no: z.number().nullable(), prospective: z.boolean(), alert: z.boolean().nullable(), sources: z.array(z.string()),
  }),
});
const comparison = z.object({
  start: instant, end: instant, upcoming: z.boolean(), ongoing: z.boolean(), run_id: z.string().nullable(), threshold: z.number().nullable(),
  reconstructed: z.boolean().default(false), generated_at: instant.nullable(), alert_cells: z.number().nullable(), matched_cells: z.number().nullable(), observed_without_alert: z.number().nullable(),
  sources_checked: z.array(z.string()), sources: z.object({ INPE: z.number(), NASA_FIRMS: z.number() }),
  detections: z.object({ type: z.literal('FeatureCollection'), features: z.array(observation) }),
});
export type HistoryComparison = z.infer<typeof comparison>;
export type HistoryDetection = z.infer<typeof observation>['properties'];
export type HistorySource = '' | 'INPE' | 'NASA_FIRMS';
export type HistoryLayer = 'overlay' | 'forecast' | 'observed';
const dayFormatter = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' });
export const brasiliaToday = () => dayFormatter.format(new Date());
export function shiftDay(day: string, days: number) {
  const value = new Date(day + 'T12:00:00Z');
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export function useNationalHistory(enabled: boolean) {
  const [day, setDay] = useState<string | null>(() => {
    const value = new URLSearchParams(window.location.search).get('dia');
    return z.iso.date().safeParse(value).success && value! <= shiftDay(brasiliaToday(), 1) ? value : null;
  });
  const [picked, setPicked] = useState<string | null>(null);
  const [full, setFull] = useState(false);
  const [source, setSource] = useState<HistorySource>('');
  const [layer, setLayer] = useState<HistoryLayer>('overlay');
  const [playing, setPlaying] = useState(false);
  const active = enabled && day !== null;
  const issues = useQuery({
    queryKey: ['risk', 'local', 'national-history', 'issues', day], enabled: active,
    queryFn: async ({ signal }) => catalog.parse((await apiClient.get(endpoint + '/issues', { params: { day }, signal })).data),
  });
  const list = issues.data?.issues;
  const runId = picked ?? issues.data?.prior_run_id ?? issues.data?.prior_reconstruction_id ?? list?.[0]?.run_id ?? null;
  if (active && picked === null && runId !== null) setPicked(runId);
  const navigate = useCallback((next: string | null) => {
    const url = new URL(window.location.href);
    if (next) url.searchParams.set('dia', next); else url.searchParams.delete('dia');
    window.history.replaceState(window.history.state, '', url);
    setPicked(null); setFull(false); setDay(next); setPlaying(false);
  }, []);
  return { active, day, navigate, picked: runId, pick: setPicked, full, setFull, source, setSource, layer, setLayer,
    playing, setPlaying, issues };
}
export type NationalHistory = ReturnType<typeof useNationalHistory>;

export function useNationalObservations(history: NationalHistory, cutoff?: NationalForecast['metadata'], liveCellSelected = false) {
  const live = !history.active && liveCellSelected && !!cutoff;
  const day = live ? dayFormatter.format(new Date(cutoff.issued_at)) : history.day;
  const picked = live ? cutoff.run_id : history.picked;
  const source = live ? '' : history.source;
  const full = live || history.full;
  const trial = !!cutoff?.trial;
  return useQuery({
    queryKey: ['risk', 'local', 'national-history', 'observations', day, picked, source, full, trial, cutoff?.threshold],
    enabled: live || (history.active && history.issues.isSuccess && (!picked || !!cutoff)),
    queryFn: async ({ signal }) => {
      const params = { day, run_id: picked || undefined, full_window: full && !!picked || undefined, trial: trial || undefined, source: source || undefined };
      const data = comparison.parse((await apiClient.get(endpoint + '/observations', { params, signal, timeout: 90_000 })).data);
      if (data.run_id !== picked || (picked && data.threshold !== cutoff?.threshold)) throw new Error('Emissão ou corte divergente.');
      return data;
    },
    refetchInterval: query => query.state.data?.ongoing || query.state.data?.upcoming ? 60_000 : false,
  });
}
