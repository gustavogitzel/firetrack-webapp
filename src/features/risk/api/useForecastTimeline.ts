import { useQuery } from '@tanstack/react-query';
import { useAtomValue } from 'jotai';
import { z } from 'zod';
import { apiClient } from '@/core/lib/api-client';
import { telemetryFiltersAtom } from '@/state/filters.atoms';
import type { FireTimelineData } from '@/features/telemetry/api/useFireTimelineQuery';

const archive = z.object({
  days: z.record(z.string(), z.string()),
  runs: z.record(z.string(), z.object({
    reconstructed: z.boolean(), points: z.array(z.tuple([z.number(), z.number()])),
  })),
});

const brasiliaDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' });
export const timelineDay = (ts: number) => brasiliaDate.format(ts * 1000);

export function useForecastTimeline(data: FireTimelineData | undefined, enabled: boolean) {
  const { state, municipality, biome } = useAtomValue(telemetryFiltersAtom);
  const start = data?.frames[0]?.ts;
  const end = data?.frames.at(-1)?.ts;
  const updated = new URLSearchParams(window.location.search).get('corte') !== 'original';
  return useQuery({
    queryKey: ['risk', 'local', 'forecast-timeline', start, end, updated, state, municipality, biome],
    enabled: enabled && start !== undefined && end !== undefined,
    queryFn: async ({ signal }) => {
      const result: z.infer<typeof archive> = { days: {}, runs: {} };
      // A custom date filter may span more than one year.
      for (let first = start!; first <= end!; first += 366 * 86400) {
        const params = { start: timelineDay(first), end: timelineDay(Math.min(end!, first + 365 * 86400)),
          updated_cut: updated, state: state || undefined, municipality: municipality || undefined, biome: biome || undefined };
        const response = await apiClient.get('/api/v1/risk/local/national-24h/timeline', { params, signal, timeout: 90_000 });
        const batch = archive.parse(response.data);
        Object.assign(result.days, batch.days);
        Object.assign(result.runs, batch.runs);
      }
      return result;
    },
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });
}
