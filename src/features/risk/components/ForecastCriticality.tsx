import { calculateFireRisk, fireRiskGrades } from '@/features/telemetry/utils/fire-risk';
import type { StateForecast } from '../api/useLocalNationalForecast';

type ForecastCriticalityProps = {
  evidence: StateForecast['properties']['evidence'];
  expanded?: boolean;
};

export function ForecastCriticality({ evidence, expanded = false }: ForecastCriticalityProps) {
  const risk = calculateFireRisk(evidence?.temperature_mean_c, evidence?.humidity_min_pct,
    evidence?.wind_max_kmh, evidence?.frp_max_mw);
  const grade = risk && fireRiskGrades[risk.level];
  return (
    <div role="group" aria-label="Criticidade estimada de propagação"
      className={expanded ? 'my-3 rounded-xl border border-violet-300/20 bg-violet-500/10 p-3' : 'my-2'}>
      <p className={expanded ? 'text-sm font-semibold text-violet-200' : 'text-[11px] font-semibold text-violet-200'}>Criticidade estimada de propagação</p>
      {risk && grade ? <>
        <p className={expanded ? 'mt-1 text-xl font-bold text-white' : 'text-sm font-bold text-white'}>
          {grade}/5 · Risco {risk.level.toLocaleLowerCase('pt-BR')}
        </p>
        <div aria-hidden="true" className="mt-1.5 flex max-w-36 gap-1">
          {Object.values(fireRiskGrades).map(step => <span key={step} className={'h-1 flex-1 rounded-full ' +
            (step <= grade ? 'bg-violet-400' : 'bg-white/15')} />)}
        </div>
        {expanded && <details className="mt-2 text-sm leading-relaxed text-white/75">
          <summary className="cursor-pointer font-medium text-violet-200">Como ler a escala</summary>
          <p className="mt-1">
          A escala estima as condições de propagação caso haja fogo. Usa a temperatura média, a umidade mínima e o vento máximo previstos pelo GFS para 24 h.
          {evidence?.frp_max_mw != null && ' Inclui a potência radiativa máxima registrada anteriormente pelo INPE na célula.'}
          </p>
        </details>}
        {evidence?.frp_max_mw == null && <p className={'mt-1 text-white/70 ' + (expanded ? 'text-sm' : 'text-[11px]')}>Somente meteorologia · sem leitura de potência radiativa anterior.</p>}
      </> : <p className="text-xs text-white/70">Indisponível para esta emissão.</p>}
    </div>
  );
}
