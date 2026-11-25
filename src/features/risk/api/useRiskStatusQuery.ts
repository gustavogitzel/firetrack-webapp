import { useQuery } from '@tanstack/react-query';
import { queryKeys } from '@/core/lib/query-keys';
import type { RiskStatus } from '../schemas/risk.schema';
import { readRiskStatus, type RiskReadError } from './risk-reader';
import { riskReadOptions, useRiskRead } from './useRiskRead';

export function useRiskStatusQuery(enabled = true) {
  const query = useQuery<RiskStatus, RiskReadError>({
    ...riskReadOptions,
    queryKey: queryKeys.risk.status(enabled),
    queryFn: ({ signal }) => readRiskStatus(signal),
    enabled,
  });
  const freshness = query.data?.available ? query.data.freshness : undefined;
  return useRiskRead(query, enabled, freshness?.expires_at, freshness?.next_expected_update);
}
