import type { RiskHorizon, RiskRun } from '../schemas/risk.schema';

const localTime = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit', month: '2-digit', year: 'numeric',
  hour: '2-digit', minute: '2-digit', timeZoneName: 'shortOffset',
});

export function formatForecastTime(instant: string) {
  return localTime.format(new Date(instant));
}

export function forecastHorizonLabel(horizon: RiskHorizon) {
  return horizon === 168 ? '7 dias' : `${horizon} h`;
}

export function forecastHistoryStatus({ publication, freshness }: Pick<RiskRun, 'publication' | 'freshness'>) {
  return [
    publication.withdrawn && 'Publicação retirada',
    publication.superseded && 'Publicação substituída',
    freshness.state === 'expired' && 'Emissão expirada',
    freshness.state === 'stale' && 'Emissão atrasada',
  ].filter(Boolean).join(' · ');
}
