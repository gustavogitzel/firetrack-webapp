import { Layer, Popup, Source } from 'react-map-gl/maplibre';
import { ArrowRight, Clock, Crosshair, MapPin, Satellite, X } from 'lucide-react';
import { useMemo, type ReactNode, type Ref } from 'react';
import type { FeatureCollection, Point } from 'geojson';
import { MapPointLayers } from '@/features/map/components/MapPointLayers';
import type { NationalForecast, StateForecast } from '../api/useLocalNationalForecast';
import { formatNationalTime } from '../utils/local-forecast-format';
import { ForecastCriticality } from './ForecastCriticality';

import { ForecastMenu } from './ForecastMenu';
export const NATIONAL_ALERT_SOURCE = 'national-forecast-points';
export const NATIONAL_ALERT_POINT = 'unclustered-national-forecast-point';
export const NATIONAL_ALERT_CLUSTER = 'national-forecast-clusters';

export function LocalNationalControls({ data, pending, openHistory, explorer }: {
  data?: NationalForecast; pending: boolean; openHistory: () => void; explorer: ReactNode;
}) {
  const count = data?.features.filter(cell => cell.properties.selected).length;
  return <ForecastMenu label="Previsão nacional de 24 horas" title="Risco Futuro · 24 h"
    icon={<Crosshair aria-hidden className="size-4 text-violet-300" />}>
    <p role="status" className="font-semibold text-violet-200">{count !== undefined
      ? count + (count === 1 ? ' alerta previsto' : ' alertas previstos')
      : pending ? 'Consultando previsão nacional…' : 'Previsão vigente indisponível'}</p>
    {data && <p className="text-white/70">Válida até {formatNationalTime(data.metadata.valid_to)}</p>}
    {explorer}
    <button type="button" className="cursor-pointer rounded-lg border border-violet-300/30 px-2 py-1.5 font-semibold text-violet-200" onClick={openHistory}>Histórico de previsões</button>
  </ForecastMenu>;
}

export function LocalNationalLayer({ data, selected, clustered, onClose, popup }: {
  data: NationalForecast; selected?: StateForecast; clustered: boolean; onClose: () => void; popup?: ReactNode;
}) {
  const points = useMemo<FeatureCollection<Point>>(() => ({
    type: 'FeatureCollection',
    features: data.features.filter(f => f.properties.selected).map(({ properties: p }) => ({
      type: 'Feature', geometry: p.marker, properties: { uf: p.uf, cell_no: p.cell_no, run_id: data.metadata.run_id },
    })),
  }), [data]);
  const grid = useMemo(() => ({
    type: 'FeatureCollection' as const,
    features: data.features.filter(f => f.properties.selected || f === selected).map(({ geometry, properties: p }) => ({
      type: 'Feature' as const, geometry, properties: { selected: p.selected },
    })),
  }), [data, selected]);
  return <>
    <Source id="national-forecast-cells" type="geojson" data={grid}>
      <Layer id="national-forecast-fill" minzoom={7} type="fill" paint={{ 'fill-color': ['case', ['get', 'selected'], '#a78bfa', '#94a3b8'], 'fill-opacity': 0.2 }} />
      <Layer id="national-forecast-outline" minzoom={7} type="line" paint={{ 'line-color': ['case', ['get', 'selected'], '#ddd6fe', '#94a3b8'], 'line-width': 1.5 }} />
    </Source>
    <Source key={String(clustered)} id={NATIONAL_ALERT_SOURCE} type="geojson" data={points}
      cluster={clustered} clusterMaxZoom={14} clusterRadius={50}>
      <MapPointLayers kind="national-forecast" source={NATIONAL_ALERT_SOURCE} clustered={clustered} />
    </Source>
    {selected && popup && <Popup key={selected.properties.uf + '/' + selected.properties.cell_no} longitude={selected.properties.marker.coordinates[0]}
      latitude={selected.properties.marker.coordinates[1]} offset={20} closeOnClick={false} closeButton={false}
      onClose={onClose} maxWidth="280px" className="firetrack-popup">
      {popup}
    </Popup>}
  </>;
}

export function LocalForecastSummary({ data, selected, detectionsLabel, mapActivityLabel, onClose, onDetails, detailsButton }: {
  data: NationalForecast; selected: StateForecast; onClose: () => void; onDetails: () => void; detailsButton: Ref<HTMLButtonElement>;
  detectionsLabel: string;
  mapActivityLabel?: string;
}) {
  return <div className="w-60 max-w-full overflow-hidden rounded-2xl border border-violet-400/40 bg-neutral-950/95 text-white shadow-2xl"
        onClick={event => event.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-violet-300/15 px-3.5 py-2.5">
          <Crosshair className="size-4 text-violet-300" />
          <strong className="flex-1 text-xs">{data.metadata.training_outcome_end ? 'Previsão histórica estadual' : data.metadata.reconstructed ? 'Reconstituição FireTrack' : 'Previsão FireTrack'} · {[selected.properties.municipality, selected.properties.uf].filter(Boolean).join(' · ')}</strong>
          <button type="button" aria-label="Fechar resumo da previsão" onClick={onClose}
            className="cursor-pointer rounded-md p-1 text-white/60 hover:bg-white/10"><X className="size-4" /></button>
        </div>
        <div className="space-y-1.5 px-3.5 py-3 text-xs">
          <p className="font-bold text-violet-200">{selected.properties.selected ? 'Alerta do modelo' : 'Sem alerta previsto'}</p>
          <p>Célula {selected.properties.cell_no} · 10 km</p>
          <ForecastCriticality evidence={selected.properties.evidence} />
          {mapActivityLabel && <p className="flex items-center gap-1.5 text-xs"><MapPin aria-hidden className="size-3.5 shrink-0 text-red-300" />{mapActivityLabel}</p>}
          <p className="flex items-center gap-1.5 text-xs text-violet-100"><Satellite aria-hidden className="size-3.5 shrink-0 text-violet-300" />{detectionsLabel}</p>
          <p className="flex items-center gap-1.5 text-[11px] text-white/65"><Clock className="size-3.5 shrink-0" />Até {formatNationalTime(data.metadata.valid_to)}</p>
        </div>
        <button type="button" ref={detailsButton} onClick={onDetails}
          className="flex min-h-10 w-full cursor-pointer items-center justify-center gap-1.5 border-t border-violet-300/20 bg-violet-500/15 px-3 py-2 text-xs font-bold text-violet-200 hover:bg-violet-500/30">
          {selected.properties.selected ? 'Ver evento de incêndio previsto' : 'Ver análise da célula'}<ArrowRight className="size-3.5" />
        </button>
      </div>;
}
