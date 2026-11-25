import { useEffect } from 'react';
import { Layer, Source, useMap } from 'react-map-gl/maplibre';
import type { ExpressionSpecification, Map as MapLibreMap } from 'maplibre-gl';
import type { RiskForecastCollection } from '../api/risk-reader';
import type { ForecastMapData } from '../utils/forecast-map-data';
import { forecastClasses } from '../utils/forecast-classes';

export const FORECAST_POINT_LAYER_ID = 'forecast-point';
const pointLayers = [FORECAST_POINT_LAYER_ID, 'forecast-point-center'];
const gridLayers = ['forecast-grid-fill', 'forecast-grid-outline', 'forecast-grid-selection'];

function orderForecastLayers(map: MapLibreMap) {
  const order = map.getLayersOrder();
  const belowPoints = order.filter(id => !pointLayers.includes(id));
  const firstObservation = belowPoints.find(id => {
    const source = map.getLayer(id)?.source;
    return source === 'fire-events' || source === 'hotspots';
  });
  const gridEnd = firstObservation ? belowPoints.indexOf(firstObservation) : belowPoints.length;
  const grid = gridLayers.filter(id => belowPoints.includes(id));
  const regional = belowPoints.filter(id => map.getLayer(id)?.source === 'state-risk-polygons');
  const surfaces = [...regional, ...grid];
  if (surfaces.some((id, i) => belowPoints[gridEnd - surfaces.length + i] !== id)) {
    for (const id of surfaces) map.moveLayer(id, firstObservation);
  }
  const updated = map.getLayersOrder();
  const points = pointLayers.filter(id => updated.includes(id));
  if (points.some((id, i) => updated[updated.length - points.length + i] !== id)) {
    for (const id of points) map.moveLayer(id);
  }
}

const classColor: ExpressionSpecification = [
  'match', ['get', 'class_label'],
  'low', forecastClasses.low.color,
  'moderate', forecastClasses.moderate.color,
  'high', forecastClasses.high.color,
  'critical', forecastClasses.critical.color,
  '#737373',
];

interface ForecastGridLayerProps {
  data: ForecastMapData;
  selectedCellId?: string | null;
  attribution: RiskForecastCollection['metadata']['attribution'];
}

export function ForecastGridLayer({ data, selectedCellId, attribution }: ForecastGridLayerProps) {
  const credit = `Meteorologia · <a href="${attribution.url}" target="_blank" rel="noreferrer">${attribution.name}</a> · <a href="${attribution.license_url}" target="_blank" rel="noreferrer">${attribution.license}</a>`;
  return (
    <Source id="forecast-grid" type="geojson" data={data.grid} attribution={credit}>
      <Layer id="forecast-grid-fill" type="fill" paint={{ 'fill-color': classColor, 'fill-opacity': 0.28 }} />
      <Layer id="forecast-grid-outline" type="line" paint={{
        'line-color': classColor,
        'line-width': 1.5,
        'line-dasharray': [3, 2],
      }} />
      <Layer id="forecast-grid-selection" type="line"
        filter={['==', ['get', 'cell_id'], selectedCellId ?? '']}
        paint={{ 'line-color': '#ede9fe', 'line-width': 3.5 }}
      />
    </Source>
  );
}

export function ForecastPointLayer({ data }: { data: ForecastMapData }) {
  const { current } = useMap();
  useEffect(() => {
    if (!current) return;
    const map = current.getMap();
    const order = () => orderForecastLayers(map);
    order();
    map.on('styledata', order);
    return () => { map.off('styledata', order); };
  }, [current]);
  return (
    <Source id="forecast-points" type="geojson" data={data.points}>
      <Layer id={FORECAST_POINT_LAYER_ID} type="circle" paint={{
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 3, 4.5, 12, 8],
        'circle-color': '#2e1065',
        'circle-stroke-color': '#ede9fe',
        'circle-stroke-width': 2,
      }} />
      <Layer id="forecast-point-center" type="circle" paint={{
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 3, 1.8, 12, 3.8],
        'circle-color': classColor,
      }} />
    </Source>
  );
}
