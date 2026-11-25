import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useRiskForecastsQuery } from '@/features/risk/api/useRiskForecastsQuery';
import { useRiskRunQuery } from '@/features/risk/api/useRiskRunQuery';
import { useRiskStatusQuery } from '@/features/risk/api/useRiskStatusQuery';
import type { RiskForecastSelection } from '@/features/risk/api/risk-reader';

const root = createRoot(document.getElementById('root')!);
const client = new QueryClient();

function Probe({ selection, enabled }: { selection: RiskForecastSelection; enabled: boolean }) {
  const result = useRiskForecastsQuery(selection, enabled);
  return createElement('output', null, JSON.stringify({
    state: result.state,
    horizon: result.data?.metadata.horizon_hours ?? null,
    cells: result.data?.features.length ?? null,
    code: result.error?.code ?? null,
  }));
}

export function render(selection: RiskForecastSelection, enabled: boolean) {
  root.render(createElement(QueryClientProvider, { client }, createElement(Probe, { selection, enabled })));
}

export async function refresh() {
  await client.invalidateQueries();
}

function PublicationProbe({ runId }: { runId: string | null }) {
  const status = useRiskStatusQuery();
  const run = useRiskRunQuery(runId);
  return createElement('output', null, JSON.stringify({
    status: status.state, available: status.data?.available ?? null,
    run: run.state, historical: run.data?.historical ?? null, eligible: run.data?.eligible_for_current ?? null,
    freshness: run.data?.freshness.state ?? null,
    expiredWindows: run.data?.validity.filter(window => window.freshness.state === 'expired').length ?? null,
  }));
}

export function showPublication(runId: string | null) {
  root.render(createElement(QueryClientProvider, { client }, createElement(PublicationProbe, { runId })));
}
