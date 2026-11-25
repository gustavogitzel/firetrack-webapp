import { Popup } from 'react-map-gl/maplibre';
import { useEffect, useRef } from 'react';
import { Crosshair, X } from 'lucide-react';
import type { RiskForecastCollection } from '@/features/risk/api/risk-reader';
import { forecastClasses } from '@/features/risk/utils/forecast-classes';
import { forecastHistoryStatus, forecastHorizonLabel, formatForecastTime } from '@/features/risk/utils/forecast-format';

interface ForecastCellDetailProps {
  cell: RiskForecastCollection['features'][number];
  metadata: RiskForecastCollection['metadata'];
  onClose: () => void;
  focusOnOpen?: boolean;
}

const qualityMessages: Record<string, string> = {
  weather_missing: 'Dados meteorológicos ausentes.',
  weather_missing_flag: 'Dados meteorológicos ausentes.',
  thermal_history_censored: 'Cobertura parcial do histórico de focos.',
  thermal_history_missing: 'Histórico de focos indisponível.',
  history_censored: 'Cobertura parcial do histórico.',
  history_incomplete: 'Histórico incompleto.',
  'missing:temperature_mean_forecast_horizon': 'Temperatura média prevista indisponível.',
  'missing:relative_humidity_min_forecast_horizon': 'Umidade relativa mínima prevista indisponível.',
  'missing:wind_speed_max_forecast_horizon': 'Velocidade máxima do vento prevista indisponível.',
  'missing:wind_speed_mean_forecast_horizon': 'Velocidade média do vento prevista indisponível.',
  'missing:precipitation_sum_forecast_horizon': 'Precipitação acumulada prevista indisponível.',
  'missing:precipitation_sum_forecast_history_7d': 'Precipitação acumulada dos últimos sete dias indisponível.',
  'missing:dry_days_count_forecast_history_30d': 'Contagem de dias secos dos últimos 30 dias indisponível.',
  'missing:thermal_count_before_cutoff_7d': 'Contagem de focos dos sete dias anteriores indisponível.',
  'missing:hours_since_last_detection': 'Tempo desde a última detecção indisponível.',
  'missing:history_age_hours': 'Idade do histórico indisponível.',
};

export function ForecastCellDetail({ cell, metadata, onClose, focusOnOpen }: ForecastCellDetailProps) {
  const properties = cell.properties;
  const risk = forecastClasses[properties.class_label];
  const { attribution } = metadata;
  const historicalStatus = metadata.historical && forecastHistoryStatus(metadata);
  const closeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (focusOnOpen) closeButton.current?.focus({ preventScroll: true });
  }, [focusOnOpen, cell.id]);
  const notices = [...new Set(properties.quality.flags.map(flag => Object.hasOwn(qualityMessages, flag) ? qualityMessages[flag] : flag))];
  return (
    <section role="dialog" aria-label="Previsão da célula"
      onKeyDown={event => {
        if (event.key === 'Escape') { event.stopPropagation(); onClose(); }
      }}
      className="w-68 max-w-full max-h-[65dvh] overflow-auto overscroll-contain rounded-2xl border border-white/15 bg-neutral-950/95 text-white shadow-2xl backdrop-blur-xl">
      <div className="flex items-center gap-2 border-b border-white/10 px-3.5 py-2.5">
        <Crosshair className="size-4 text-violet-300" aria-hidden="true" />
        <h3 className="flex-1 text-xs font-extrabold">{metadata.historical ? 'Risco Futuro · histórico' : 'Risco Futuro'}</h3>
        <button type="button" ref={closeButton} onClick={onClose} aria-label="Fechar previsão"
          className="rounded-md p-2 text-white/70 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-violet-300">
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>
      <div className="space-y-2.5 px-3.5 py-3 text-xs">
        <div className="flex items-center gap-2 font-bold">
          <span className="size-2.5 rounded-full" style={{ backgroundColor: risk.color }} aria-hidden="true" />
          <span>Risco {risk.label.toLocaleLowerCase('pt-BR')}</span>
          <span className="ml-auto text-white/70">{forecastHorizonLabel(properties.horizon_hours)}</span>
        </div>
        {historicalStatus && <p className="text-[11px] text-amber-200">{historicalStatus}</p>}
        <dl className="space-y-1.5 text-[11px]">
          <div>
            <dt className="text-white/60">Célula da grade</dt>
            <dd className="break-all font-mono">{properties.cell_id}</dd>
          </div>
          <div>
            <dt className="text-white/60">Emissão</dt>
            <dd><time dateTime={properties.risk_issued_at}>{formatForecastTime(properties.risk_issued_at)}</time></dd>
          </div>
          <div>
            <dt className="text-white/60">Início da validade</dt>
            <dd><time dateTime={properties.valid_from}>{formatForecastTime(properties.valid_from)}</time></dd>
          </div>
          <div>
            <dt className="text-white/60">Válida até</dt>
            <dd><time dateTime={properties.valid_to}>{formatForecastTime(properties.valid_to)}</time></dd>
          </div>
          <div>
            <dt className="text-white/60">Atualização esperada</dt>
            <dd><time dateTime={metadata.freshness.next_expected_update}>{formatForecastTime(metadata.freshness.next_expected_update)}</time></dd>
          </div>
          <div>
            <dt className="text-white/60">Versão do modelo</dt>
            <dd className="break-all font-mono">{properties.model_version}</dd>
          </div>
        </dl>
        <p className="text-[11px] leading-relaxed text-white/75">O ponto representa o risco relativo da célula inteira. A ocorrência de incêndio é incerta.</p>
        {properties.quality.has_flags && (
          <div className="text-[11px] text-amber-300">
            <p>Esta previsão tem ressalvas de qualidade.</p>
            {notices.length > 0 && <ul className="list-inside list-disc">{notices.map(notice => <li key={notice}>{notice}</li>)}</ul>}
          </div>
        )}
        <p className="border-t border-white/10 pt-2 text-[10px] text-white/65">
          Meteorologia · <a href={attribution.url} target="_blank" rel="noreferrer" className="underline">{attribution.name}</a>
          {' · '}<a href={attribution.license_url} target="_blank" rel="noreferrer" className="underline">{attribution.license}</a>
        </p>
      </div>
    </section>
  );
}

export function ForecastCellPopup({ coordinates, ...detail }: ForecastCellDetailProps & { coordinates: readonly [number, number] }) {
  return (
    <Popup longitude={coordinates[0]} latitude={coordinates[1]} onClose={detail.onClose}
      closeOnClick={false} closeButton={false} offset={14} maxWidth="300px" className="firetrack-popup">
      <ForecastCellDetail {...detail} />
    </Popup>
  );
}
