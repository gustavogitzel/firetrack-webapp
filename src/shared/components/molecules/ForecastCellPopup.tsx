import { Popup } from 'react-map-gl/maplibre';
import { Crosshair, X } from 'lucide-react';
import type { RiskForecastCollection } from '@/features/risk/api/risk-reader';
import { forecastClasses } from '@/features/risk/utils/forecast-classes';

interface ForecastCellPopupProps {
  cell: RiskForecastCollection['features'][number];
  coordinates: readonly [number, number];
  metadata: RiskForecastCollection['metadata'];
  onClose: () => void;
}

const dateTime = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit', month: '2-digit', year: 'numeric',
  hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
});

export function ForecastCellPopup({ cell, coordinates, metadata, onClose }: ForecastCellPopupProps) {
  const properties = cell.properties;
  const risk = forecastClasses[properties.class_label];
  const { attribution } = metadata;
  return (
    <Popup longitude={coordinates[0]} latitude={coordinates[1]} onClose={onClose}
      closeOnClick={false} closeButton={false} offset={14} maxWidth="300px" className="firetrack-popup">
      <section role="dialog" aria-label="Previsão da célula"
        className="w-68 max-w-[80vw] max-h-[60vh] overflow-auto rounded-2xl border border-white/15 bg-neutral-950/95 text-white shadow-2xl backdrop-blur-xl">
        <div className="flex items-center gap-2 border-b border-white/10 px-3.5 py-2.5">
          <Crosshair className="size-4 text-violet-300" aria-hidden="true" />
          <h3 className="flex-1 text-xs font-extrabold">{metadata.historical ? 'Risco Futuro · histórico' : 'Risco Futuro'}</h3>
          <button type="button" onClick={onClose} aria-label="Fechar previsão"
            className="rounded-md p-1 text-white/60 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-violet-300">
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
        <div className="space-y-2.5 px-3.5 py-3 text-xs">
          <div className="flex items-center gap-2 font-bold">
            <span className="size-2.5 rounded-full" style={{ backgroundColor: risk.color }} aria-hidden="true" />
            <span>Risco {risk.label.toLocaleLowerCase('pt-BR')}</span>
            <span className="ml-auto text-white/70">{properties.horizon_hours === 168 ? '7 dias' : `${properties.horizon_hours} h`}</span>
          </div>
          <dl className="space-y-1.5 text-[11px]">
            <div>
              <dt className="text-white/60">Célula da grade</dt>
              <dd className="break-all font-mono">{properties.cell_id}</dd>
            </div>
            <div>
              <dt className="text-white/60">Emissão</dt>
              <dd><time dateTime={properties.risk_issued_at}>{dateTime.format(new Date(properties.risk_issued_at))}</time></dd>
            </div>
            <div>
              <dt className="text-white/60">Válida até</dt>
              <dd><time dateTime={properties.valid_to}>{dateTime.format(new Date(properties.valid_to))}</time></dd>
            </div>
          </dl>
          <p className="text-[11px] leading-relaxed text-white/75">O ponto representa o risco relativo da célula inteira. A ocorrência de incêndio é incerta.</p>
          {properties.quality.has_flags && (
            <p className="text-[11px] text-amber-300">Esta previsão tem ressalvas de qualidade.</p>
          )}
          <p className="border-t border-white/10 pt-2 text-[10px] text-white/65">
            Meteorologia · <a href={attribution.url} target="_blank" rel="noreferrer" className="underline">{attribution.name}</a>
            {' · '}<a href={attribution.license_url} target="_blank" rel="noreferrer" className="underline">{attribution.license}</a>
          </p>
        </div>
      </section>
    </Popup>
  );
}
