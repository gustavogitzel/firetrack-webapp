import { skipToken, useQuery } from '@tanstack/react-query';
import { queryKeys } from '@/core/lib/query-keys';
import type { RiskRun } from '../schemas/risk.schema';
import { readRiskRun, type RiskReadError } from './risk-reader';
import { expiredFreshness, riskReadOptions, useRiskRead } from './useRiskRead';

export function useRiskRunQuery(runId: string | null, enabled = true) {
  const active = enabled && runId !== null;
  const query = useQuery<RiskRun, RiskReadError>({
    ...riskReadOptions,
    queryKey: queryKeys.risk.run(active ? runId : null),
    queryFn: active ? ({ signal }) => readRiskRun(runId, signal) : skipToken,
    enabled: active,
  });
  return useRiskRead(query, active, query.data?.freshness.expires_at, undefined, run => ({
    ...run,
    eligible_for_current: false,
    freshness: expiredFreshness(run.freshness, run.risk_issued_at),
    validity: run.validity.map(window => ({
      ...window,
      freshness: expiredFreshness(window.freshness, window.valid_from),
    })),
  }));
}
