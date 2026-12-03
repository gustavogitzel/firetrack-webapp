import { useEffect, useMemo, useState } from 'react';
import { useAtom, useAtomValue } from 'jotai';
import type { Map } from 'maplibre-gl';
import { env } from '@/core/config/env';
import { enableRiskForecastAtom, forecastHorizonAtom, historicalForecastRunAtom, selectedForecastCellAtom } from '@/state/forecast.atoms';
import type { RiskBounds, RiskForecastCollection } from '@/features/risk/api/risk-reader';
import type { RiskHorizon, RiskRun } from '@/features/risk/schemas/risk.schema';
import { useRiskForecastsQuery } from '@/features/risk/api/useRiskForecastsQuery';
import { useRiskRunQuery } from '@/features/risk/api/useRiskRunQuery';
import { useRiskStatusQuery } from '@/features/risk/api/useRiskStatusQuery';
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

function matchesHistoricalRun(collection: RiskForecastCollection, run: RiskRun) {
  const { metadata, features } = collection;
  const window = run.validity.find(item => item.horizon_hours === metadata.horizon_hours);
  const model = run.provenance.models.find(item => item.horizon_hours === metadata.horizon_hours);
  return metadata.run_id === run.run_id && metadata.grid_version === run.grid_version
    && metadata.profile_version === run.profile_version && metadata.deployment_scope === run.deployment_scope
    && metadata.risk_issued_at === run.risk_issued_at
    && window?.valid_from === metadata.valid_from && window.valid_to === metadata.valid_to
    && metadata.publication.withdrawn === run.publication.withdrawn
    && metadata.publication.superseded === run.publication.superseded
    && metadata.publication.is_current === run.publication.is_current
    && features.every(({ properties }) => properties.model_version === model?.model_version
      && properties.release_revision === model.release_revision);
}

export function useForecastMapLayer(map: Map | null) {
  const requested = useAtomValue(enableRiskForecastAtom);
  const [horizon, changeHorizon] = useAtom(forecastHorizonAtom);
  const [historicalRunId, changeRun] = useAtom(historicalForecastRunAtom);
  const [selection, select] = useAtom(selectedForecastCellAtom);
  const [head, setHead] = useState<{ id: string; changed: boolean } | null>(null);
  const enabled = env.VITE_RISK_FORECAST_ENABLED && !env.VITE_LOCAL_NATIONAL_FORECAST && requested;
  const bounds = useForecastBounds(enabled ? map : null);
  const historical = historicalRunId !== null;
  const runRead = useRiskRunQuery(historicalRunId, enabled);
  const request = { horizonHours: horizon, bbox: bounds ?? undefined };
  const read = useRiskForecastsQuery(historical
    ? { ...request, mode: 'historical', runId: historicalRunId } : { ...request, mode: 'current' },
  enabled && !!bounds && (!historical || !!runRead.data), head?.id);
  const status = useRiskStatusQuery(enabled && !historical && read.error?.kind === 'unavailable');
  const mismatch = useMemo(() => !!(read.data && runRead.data && !matchesHistoricalRun(read.data, runRead.data)),
    [read.data, runRead.data]);
  const collection = mismatch ? undefined : read.data;
  const data = useMemo(() => collection ? toForecastMapData(collection) : null, [collection]);
  const metadata = collection?.metadata;
  const currentId = !historical && data ? metadata?.run_id : undefined;
  const changed = !!collection?.headChanged;
  if ((!enabled || historical) && head) setHead(null);
  else if (currentId && (head?.id !== currentId || (changed && !head.changed))) {
    setHead({ id: currentId, changed: changed || head !== null });
  }
  useEffect(() => {
    if (!enabled && historical) changeRun(null);
  }, [enabled, historical, changeRun]);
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

  function setHorizon(next: RiskHorizon) {
    if (next === horizon) return;
    select(null);
    changeHorizon(next);
  }

  function setRun(next: string | null) {
    select(null);
    changeRun(next);
  }

  function selectCell(id: string) {
    const point = data?.points.features.find(feature => feature.properties.cell_id === id);
    select(point ? point.properties : null);
  }

  const error = runRead.error ?? read.error;
  let message: string | undefined;
  if (enabled) {
    if (error) message = error.message;
    else if (mismatch) message = 'Os dados históricos divergem para a emissão selecionada.';
    else if (!collection) message = 'Carregando previsão…';
    else if (!data) message = 'Não foi possível desenhar a grade da previsão.';
    else if (!data.grid.features.length) message = 'Sem células previstas neste recorte.';
    else if (!historical && metadata?.freshness.state === 'stale') message = 'Emissão atrasada.';
  }
  function retry() {
    if (historical) runRead.refetch();
    read.refetch();
  }

  return {
    enabled, horizon, setHorizon, historicalRunId, setRun,
    suggestedRunId: status.data?.last_success?.run_id ?? currentId ?? head?.id ?? null,
    headChanged: !!currentId && head?.id === currentId && head.changed,
    nextExpectedUpdate: metadata?.freshness.next_expected_update ?? error?.nextExpectedUpdate,
    data, metadata, run: mismatch ? undefined : runRead.data, cell, cells: data && collection ? collection.features : [],
    textSelection: !!cell && selection?.anchorLongitude === undefined,
    coordinates, select, selectCell, message, retry: error || mismatch ? retry : undefined,
  };
}
