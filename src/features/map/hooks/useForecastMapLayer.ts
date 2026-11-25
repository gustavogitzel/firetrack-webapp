import { useEffect, useMemo, useState } from 'react';
import { useAtom, useAtomValue } from 'jotai';
import type { Map } from 'maplibre-gl';
import { env } from '@/core/config/env';
import { enableRiskForecastAtom, forecastHorizonAtom, selectedForecastCellAtom } from '@/state/forecast.atoms';
import type { RiskBounds } from '@/features/risk/api/risk-reader';
import { useRiskForecastsQuery } from '@/features/risk/api/useRiskForecastsQuery';
import { forecastViewport } from '@/features/risk/utils/forecast-viewport';
import { toForecastMapData } from '@/features/risk/utils/forecast-map-data';

function useForecastBounds(map: Map | null) {
  const [bounds, setBounds] = useState<RiskBounds | null>(null);
  useEffect(() => {
    if (!map) return;
    let timer: ReturnType<typeof setTimeout>;
    const update = () => {
      const area = map.getBounds();
      setBounds(forecastViewport(area.getWest(), area.getSouth(), area.getEast(), area.getNorth()));
    };
    function moving() {
      clearTimeout(timer);
      setBounds(null);
    }
    function settled() {
      clearTimeout(timer);
      timer = setTimeout(update, 120);
    }
    update();
    map.on('movestart', moving);
    map.on('moveend', settled);
    map.on('resize', settled);
    return () => {
      clearTimeout(timer);
      map.off('movestart', moving);
      map.off('moveend', settled);
      map.off('resize', settled);
      setBounds(null);
    };
  }, [map]);
  return map ? bounds : null;
}

export function useForecastMapLayer(map: Map | null) {
  const requested = useAtomValue(enableRiskForecastAtom);
  const horizon = useAtomValue(forecastHorizonAtom);
  const [selection, select] = useAtom(selectedForecastCellAtom);
  const enabled = env.VITE_RISK_FORECAST_ENABLED && requested;
  const bounds = useForecastBounds(enabled ? map : null);
  const read = useRiskForecastsQuery({ mode: 'current', horizonHours: horizon, bbox: bounds ?? undefined }, enabled && !!bounds);
  const collection = read.data;
  const data = useMemo(() => collection ? toForecastMapData(collection) : null, [collection]);
  const metadata = collection?.metadata;
  const selectedIndex = selection && metadata && data
    && selection.run_id === metadata.run_id && selection.grid_version === metadata.grid_version
    && selection.horizon_hours === metadata.horizon_hours
    ? collection.features.findIndex(cell => cell.id === selection.cell_id) : -1;
  const cell = collection?.features[selectedIndex];
  const point = data?.points.features[selectedIndex]?.geometry.coordinates;
  const coordinates = point && selection?.anchorLongitude !== undefined
    ? [point[0] + 360 * Math.round((selection.anchorLongitude - point[0]) / 360), point[1]] as const : point;
  useEffect(() => {
    if (selection && !cell) select(null);
  }, [selection, cell, select]);

  let message: string | undefined;
  if (enabled) {
    if (read.error) message = read.error.message;
    else if (!collection) message = 'Carregando previsão…';
    else if (!data) message = 'Não foi possível desenhar a grade da previsão.';
    else if (!data.grid.features.length) message = 'Sem células previstas neste recorte.';
    else if (metadata?.freshness.state === 'stale') message = 'Emissão atrasada.';
  }
  return { enabled, horizon, data, metadata, cell, coordinates, select, message, retry: read.error ? read.refetch : undefined };
}
