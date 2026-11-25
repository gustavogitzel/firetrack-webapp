import { useCallback, useSyncExternalStore } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import type { RiskRun } from '../schemas/risk.schema';
import { RiskReadError } from './risk-reader';

export const riskReadOptions = {
  gcTime: 0,
  staleTime: 0,
  retry: false,
  networkMode: 'always',
  refetchInterval: 60_000,
  refetchOnMount: 'always',
  refetchOnWindowFocus: 'always',
  refetchOnReconnect: 'always',
} as const;

type RiskReadState<T> =
  | { state: 'disabled' | 'loading'; data?: never; error?: never }
  | { state: 'ready'; data: T; error?: never }
  | { state: 'error'; data?: never; error: RiskReadError };

export function expiredFreshness(freshness: RiskRun['freshness'], issuedAt: string) {
  return {
    ...freshness,
    state: 'expired' as const,
    age_seconds: Math.max(freshness.age_seconds, (Date.now() - Date.parse(issuedAt)) / 1000),
  };
}

export function useRiskRead<T>(
  query: UseQueryResult<T, RiskReadError>,
  enabled: boolean,
  expiresAt?: string,
  nextExpectedUpdate?: string,
  expiredHistory?: (data: T) => T,
): RiskReadState<T> & { refetch: () => void } {
  const deadline = enabled && expiresAt ? Date.parse(expiresAt) : Infinity;
  const subscribe = useCallback((notify: () => void) => {
    if (!Number.isFinite(deadline)) return () => {};
    let timer: ReturnType<typeof setTimeout>;
    function schedule() {
      const remaining = deadline - Date.now();
      if (remaining <= 0) notify();
      else timer = setTimeout(schedule, Math.min(remaining, 2_147_483_647));
    }
    schedule();
    return () => clearTimeout(timer);
  }, [deadline]);
  const expired = useSyncExternalStore(subscribe, () => Date.now() >= deadline);
  const refetch = () => { if (enabled) void query.refetch(); };

  if (!enabled) return { state: 'disabled', refetch };
  if (query.isError) return { state: 'error', error: query.error, refetch };
  if (!query.isSuccess || !query.isFetchedAfterMount) return { state: 'loading', refetch };
  if (expired) {
    if (expiredHistory) return { state: 'ready', data: expiredHistory(query.data), refetch };
    return { state: 'error', error: new RiskReadError('unavailable', 'forecast_expired', undefined, nextExpectedUpdate), refetch };
  }
  return { state: 'ready', data: query.data, refetch };
}
