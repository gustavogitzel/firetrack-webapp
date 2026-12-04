import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useAtomValue } from 'jotai';
import { telemetryFiltersAtom } from '@/state/filters.atoms';
import { queryKeys } from '@/core/lib/query-keys';
import { apiClient } from '@/core/lib/api-client';
import { periodParams } from '../utils/period';
import { FireEventsListSchema } from '../schemas/telemetry.schema';
import type { FireEventSummary } from '../schemas/telemetry.schema';

export function useFireEventsQuery(enabled = true) {
  const filters = useAtomValue(telemetryFiltersAtom);

  return useQuery({
    queryKey: queryKeys.telemetry.current(filters),
    queryFn: async (): Promise<FireEventSummary[]> => {
      const response = await apiClient.get('/api/v1/fire-events/current', {
        params: {
          ...periodParams(filters),
          min_anomalies: filters.minAnomalies,
          biome: filters.biome ?? undefined,
          state: filters.state ?? undefined,
          municipality: filters.municipality || undefined,
          satellite: filters.satellite ?? undefined,
        },
      });
      return FireEventsListSchema.parse(response.data);
    },
    enabled,
    placeholderData: keepPreviousData,
    staleTime: 1000 * 30,
    refetchInterval: enabled ? 1000 * 60 : false,
    refetchOnWindowFocus: true,
  });
}
