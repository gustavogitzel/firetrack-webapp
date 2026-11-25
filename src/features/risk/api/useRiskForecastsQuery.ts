import { useQuery } from '@tanstack/react-query';
import { queryKeys } from '@/core/lib/query-keys';
import { readRiskForecasts, type RiskForecastSelection, type RiskForecastCollection, type RiskReadError } from './risk-reader';
import { expiredFreshness, riskReadOptions, useRiskRead } from './useRiskRead';

export function useRiskForecastsQuery(selection: RiskForecastSelection, enabled = true, displayedRunId?: string) {
  const query = useQuery<RiskForecastCollection, RiskReadError>({
    ...riskReadOptions,
    queryKey: queryKeys.risk.forecasts(enabled ? selection : null),
    queryFn: ({ signal }) => readRiskForecasts(selection, signal),
    enabled,
  });
  const freshness = query.data?.metadata.freshness;
  const result = useRiskRead(query, enabled, freshness?.expires_at, freshness?.next_expected_update,
    selection.mode === 'historical' ? collection => ({
      ...collection,
      metadata: {
        ...collection.metadata,
        freshness: expiredFreshness(collection.metadata.freshness, collection.metadata.risk_issued_at),
      },
    }) : undefined);
  if (result.state === 'ready' && selection.mode === 'current' && displayedRunId && displayedRunId !== result.data.metadata.run_id) {
    return { ...result, data: { ...result.data, headChanged: true } };
  }
  return result;
}
