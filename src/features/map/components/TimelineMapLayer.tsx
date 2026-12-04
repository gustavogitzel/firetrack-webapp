import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { timelineDay, useForecastTimeline } from '@/features/risk/api/useForecastTimeline';
import { Layer, Source } from 'react-map-gl/maplibre';
import type * as maplibregl from 'maplibre-gl';
import { useAtomValue } from 'jotai';
import { useFireTimelineQuery, type FireTimelineData } from '@/features/telemetry/api/useFireTimelineQuery';
import {
  timelineCursorStore,
  timelineTrailFramesAtom,
} from '@/state/timeline.atoms';

const EMPTY_COLLECTION: GeoJSON.FeatureCollection<GeoJSON.Point> = {
  type: 'FeatureCollection',
  features: [],
};

export const TIMELINE_SOURCE_ID = 'fire-timeline';
const HEATMAP_LAYER_ID = 'fire-timeline-heatmap';
const GLOW_LAYER_ID = 'fire-timeline-glow';
const CORE_LAYER_ID = 'fire-timeline-core';
const FORECAST_SOURCE_ID = 'forecast-timeline';
const FORECAST_LAYER_ID = 'forecast-timeline-points';

function buildWindowCollection(
  data: FireTimelineData,
  headFrame: number,
  trailFrames: number,
): GeoJSON.FeatureCollection<GeoJSON.Point> {
  const clampedHead = Math.max(0, Math.min(headFrame, data.frameCount - 1));
  const startFrame = Math.max(0, clampedHead - trailFrames + 1);
  const features: GeoJSON.Feature<GeoJSON.Point>[] = [];

  for (let frame = startFrame; frame <= clampedHead; frame++) {
    const bucket = data.featuresByFrame[frame];
    if (!bucket || bucket.length === 0) continue;
    for (let i = 0; i < bucket.length; i++) {
      features.push(bucket[i]);
    }
  }

  return {
    type: 'FeatureCollection',
    features,
  };
}

function applyFadeExpressions(
  map: maplibregl.Map,
  cursorFrame: number,
  trailFrames: number,
) {
  const maxAge = Math.max(1, trailFrames);
  const ageExpr: maplibregl.ExpressionSpecification = [
    'max',
    0,
    ['-', cursorFrame, ['get', 'f']],
  ];

  if (map.getLayer(CORE_LAYER_ID)) {
    map.setPaintProperty(CORE_LAYER_ID, 'circle-opacity', [
      'interpolate',
      ['linear'],
      ageExpr,
      0,
      0.95,
      maxAge * 0.45,
      0.65,
      maxAge,
      0.16,
    ]);
    map.setPaintProperty(CORE_LAYER_ID, 'circle-color', [
      'interpolate',
      ['linear'],
      ageExpr,
      0,
      '#fde047',
      maxAge * 0.25,
      '#fb923c',
      maxAge * 0.65,
      '#ef4444',
      maxAge,
      '#7f1d1d',
    ]);
  }

  if (map.getLayer(GLOW_LAYER_ID)) {
    map.setPaintProperty(GLOW_LAYER_ID, 'circle-opacity', [
      'interpolate',
      ['linear'],
      ageExpr,
      0,
      0.42,
      maxAge,
      0.06,
    ]);
  }
}

interface TimelineMapLayerProps {
  mapInstance: maplibregl.Map | null;
  compare: boolean;
}

function ForecastPoints({ data, map }: { data: FireTimelineData; map: maplibregl.Map | null }) {
  const { data: archive } = useForecastTimeline(data, true);
  const index = useSyncExternalStore(timelineCursorStore.subscribe, () => Math.floor(timelineCursorStore.getFrame()));
  const frame = data.frames[Math.min(index, data.frameCount - 1)];
  const run = frame && archive?.runs[archive.days[timelineDay(frame.ts)]];
  const points = useMemo<GeoJSON.FeatureCollection<GeoJSON.Point>>(() => ({
    type: 'FeatureCollection', features: (run?.points ?? []).map(coordinates => ({
      type: 'Feature', geometry: { type: 'Point', coordinates }, properties: {},
    })),
  }), [run]);
  useEffect(() => {
    if (!map) return;
    const orderLayers = () => {
      if (!map.getLayer(FORECAST_LAYER_ID) || !map.getLayer(CORE_LAYER_ID)) return;
      const order = map.getLayersOrder();
      if (order.indexOf(FORECAST_LAYER_ID) < order.indexOf(CORE_LAYER_ID)) map.moveLayer(FORECAST_LAYER_ID);
    };
    orderLayers();
    map.on('styledata', orderLayers);
    return () => { map.off('styledata', orderLayers); };
  }, [map]);
  return <Source id={FORECAST_SOURCE_ID} type="geojson" data={points}>
    <Layer id={FORECAST_LAYER_ID} type="circle" paint={{
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 3, 2.5, 8, 4.5],
      'circle-color': '#a855f7', 'circle-opacity': 0.98,
    }} />
  </Source>;
}

export function TimelineMapLayer({ mapInstance, compare }: TimelineMapLayerProps) {
  const { data } = useFireTimelineQuery(true);
  const trailFrames = useAtomValue(timelineTrailFramesAtom);
  const lastRenderedHeadRef = useRef<number>(-1);
  const lastDataRef = useRef<FireTimelineData | undefined>(undefined);
  const lastTrailRef = useRef<number>(trailFrames);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    if (!mapInstance || !data) return;

    const syncMapToFrame = (cursorFrame: number) => {
      const source = mapInstance.getSource<maplibregl.GeoJSONSource>(TIMELINE_SOURCE_ID);
      if (!source) return;

      const head = Math.max(0, Math.min(Math.floor(cursorFrame), data.frameCount - 1));
      const needsDataUpdate =
        head !== lastRenderedHeadRef.current ||
        data !== lastDataRef.current ||
        trailFrames !== lastTrailRef.current;

      if (needsDataUpdate) {
        source.setData(buildWindowCollection(data, head, trailFrames));
        lastRenderedHeadRef.current = head;
        lastDataRef.current = data;
        lastTrailRef.current = trailFrames;
      }

      applyFadeExpressions(mapInstance, cursorFrame, trailFrames);
    };

    const scheduleSync = () => {
      if (rafRef.current !== null) return;
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        syncMapToFrame(timelineCursorStore.getFrame());
      });
    };

    let renderedSource: maplibregl.GeoJSONSource | undefined;
    const renderInitial = () => {
      const source = mapInstance.getSource<maplibregl.GeoJSONSource>(TIMELINE_SOURCE_ID);
      if (!source || source === renderedSource) return;
      renderedSource = source;
      lastRenderedHeadRef.current = -1;
      syncMapToFrame(timelineCursorStore.getFrame());
    };

    renderInitial();
    mapInstance.on('styledata', renderInitial);

    const unsubscribe = timelineCursorStore.subscribe(scheduleSync);

    return () => {
      unsubscribe();
      mapInstance.off('styledata', renderInitial);
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [mapInstance, data, trailFrames]);

  return (
    data && <><Source id={TIMELINE_SOURCE_ID} type="geojson" data={EMPTY_COLLECTION}>
      <Layer
        id={HEATMAP_LAYER_ID}
        type="heatmap"
        paint={{
          'heatmap-weight': [
            'interpolate',
            ['linear'],
            ['get', 'a'],
            1, 0.2,
            15, 0.65,
            80, 1.0,
          ],
          'heatmap-intensity': [
            'interpolate',
            ['linear'],
            ['zoom'],
            3, 0.85,
            7, 1.5,
            11, 2.2,
          ],
          'heatmap-color': [
            'interpolate',
            ['linear'],
            ['heatmap-density'],
            0, 'rgba(0, 0, 0, 0)',
            0.2, 'rgba(234, 88, 12, 0.35)',
            0.5, 'rgba(239, 68, 68, 0.6)',
            0.8, 'rgba(251, 146, 60, 0.8)',
            1, 'rgba(254, 240, 138, 0.92)',
          ],
          'heatmap-radius': [
            'interpolate',
            ['linear'],
            ['zoom'],
            3, 12,
            6, 20,
            10, 28,
          ],
          'heatmap-opacity': 0.55,
        }}
      />
      <Layer
        id={GLOW_LAYER_ID}
        type="circle"
        paint={{
          'circle-color': '#ef4444',
          'circle-radius': [
            'interpolate',
            ['linear'],
            ['zoom'],
            3, ['interpolate', ['linear'], ['get', 'a'], 1, 4, 20, 8, 150, 14],
            8, ['interpolate', ['linear'], ['get', 'a'], 1, 8, 20, 16, 150, 28],
          ],
          'circle-opacity': 0.35,
          'circle-blur': 1,
        }}
      />
      <Layer
        id={CORE_LAYER_ID}
        type="circle"
        paint={{
          'circle-color': '#fb923c',
          'circle-radius': [
            'interpolate',
            ['linear'],
            ['zoom'],
            3, ['interpolate', ['linear'], ['get', 'a'], 1, 2, 20, 4, 150, 7],
            8, ['interpolate', ['linear'], ['get', 'a'], 1, 4, 20, 7, 150, 12],
          ],
          'circle-opacity': 0.9,
        }}
      />
    </Source>{compare && <ForecastPoints data={data} map={mapInstance} />}</>
  );
}

