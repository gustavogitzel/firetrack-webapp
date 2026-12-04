import { useCallback, useEffect, useMemo } from 'react';
import { timelineDay, useForecastTimeline } from '@/features/risk/api/useForecastTimeline';
import { Layer, Source } from 'react-map-gl/maplibre';
import type * as maplibregl from 'maplibre-gl';
import { useAtomValue } from 'jotai';
import { useFireTimelineQuery, type FireTimelineData } from '@/features/telemetry/api/useFireTimelineQuery';
import { timelineCursorStore, timelineTrailFramesAtom } from '@/state/timeline.atoms';

type Point = GeoJSON.Feature<GeoJSON.Point>;
type FramePoints = (frame: number, head: number) => Point[];
const EMPTY_COLLECTION: GeoJSON.FeatureCollection<GeoJSON.Point> = {
  type: 'FeatureCollection', features: [],
};

export const TIMELINE_SOURCE_ID = 'fire-timeline';
const OBSERVED = {
  source: TIMELINE_SOURCE_ID, heat: 'fire-timeline-heatmap', glow: 'fire-timeline-glow', core: 'fire-timeline-core',
  colors: ['#fde047', '#fb923c', '#ef4444', '#7f1d1d'],
  density: ['rgba(234, 88, 12, 0.35)', 'rgba(239, 68, 68, 0.6)', 'rgba(251, 146, 60, 0.8)', 'rgba(254, 240, 138, 0.92)'],
};
const FORECAST = {
  source: 'forecast-timeline', heat: 'forecast-timeline-heatmap', glow: 'forecast-timeline-glow', core: 'forecast-timeline-points',
  colors: ['#c084fc', '#a855f7', '#9333ea', '#581c87'],
  density: ['rgba(109, 40, 217, 0.35)', 'rgba(147, 51, 234, 0.6)', 'rgba(168, 85, 247, 0.8)', 'rgba(216, 180, 254, 0.92)'],
};
const layerOrder = [OBSERVED.heat, FORECAST.heat, OBSERVED.glow, FORECAST.glow, OBSERVED.core, FORECAST.core];

function orderTimelineLayers(map: maplibregl.Map) {
  const order = [...map.getLayersOrder()];
  if (!layerOrder.every(id => order.includes(id))) return;
  for (let i = layerOrder.length - 2; i >= 0; i--) {
    const id = layerOrder[i];
    const next = layerOrder[i + 1];
    if (order.indexOf(id) > order.indexOf(next)) {
      map.moveLayer(id, next);
      order.splice(order.indexOf(id), 1);
      order.splice(order.indexOf(next), 0, id);
    }
  }
}

function applyFade(map: maplibregl.Map, style: typeof OBSERVED, cursor: number, trail: number) {
  const age: maplibregl.ExpressionSpecification = ['max', 0, ['-', cursor, ['get', 'f']]];
  map.setPaintProperty(style.core, 'circle-opacity', [
    'interpolate', ['linear'], age, 0, 0.95, trail * 0.45, 0.65, trail, 0.16,
  ]);
  map.setPaintProperty(style.core, 'circle-color', [
    'interpolate', ['linear'], age,
    0, style.colors[0], trail * 0.25, style.colors[1], trail * 0.65, style.colors[2], trail, style.colors[3],
  ]);
  map.setPaintProperty(style.glow, 'circle-opacity', [
    'interpolate', ['linear'], age, 0, 0.42, trail, 0.06,
  ]);
}

interface SeriesProps {
  map: maplibregl.Map | null;
  frameCount: number;
  pointsAt: FramePoints;
  style: typeof OBSERVED;
}

function TimelineSeries({ map, frameCount, pointsAt, style }: SeriesProps) {
  const trail = useAtomValue(timelineTrailFramesAtom);
  useEffect(() => {
    if (!map || frameCount === 0) return;
    let source: maplibregl.GeoJSONSource | undefined;
    let core: ReturnType<typeof map.getLayer>;
    let lastHead = -1;
    let raf: number | undefined;
    const render = () => {
      if (!source) return;
      const cursor = timelineCursorStore.getFrame();
      const head = Math.min(Math.floor(cursor), frameCount - 1);
      if (head !== lastHead) {
        const features: Point[] = [];
        for (let frame = Math.max(0, head - trail + 1); frame <= head; frame++) {
          for (const point of pointsAt(frame, head)) features.push(point);
        }
        lastHead = head;
        source.setData({ type: 'FeatureCollection', features });
      }
      applyFade(map, style, cursor, trail);
    };
    const syncStyle = () => {
      const current = map.getSource<maplibregl.GeoJSONSource>(style.source);
      const currentCore = map.getLayer(style.core);
      if (!current || !currentCore || !map.getLayer(style.glow)) {
        source = undefined;
        return;
      }
      if (style === FORECAST) orderTimelineLayers(map);
      if (source === current && core === currentCore) return;
      source = current;
      core = currentCore;
      lastHead = -1;
      render();
    };
    syncStyle();
    map.on('styledata', syncStyle);
    const unsubscribe = timelineCursorStore.subscribe(() => {
      if (raf !== undefined) return;
      raf = requestAnimationFrame(() => { raf = undefined; render(); });
    });
    return () => {
      unsubscribe();
      map.off('styledata', syncStyle);
      if (raf !== undefined) cancelAnimationFrame(raf);
    };
  }, [map, frameCount, pointsAt, style, trail]);

  return (
    <Source id={style.source} type="geojson" data={EMPTY_COLLECTION}>
      <Layer
        id={style.heat}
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
            0.2, style.density[0],
            0.5, style.density[1],
            0.8, style.density[2],
            1, style.density[3],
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
        id={style.glow}
        type="circle"
        paint={{
          'circle-color': style.colors[2],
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
        id={style.core}
        type="circle"
        paint={{
          'circle-color': style.colors[1],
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
    </Source>
  );
}

function ForecastPoints({ map, data }: { map: maplibregl.Map | null; data: FireTimelineData }) {
  const { data: archive } = useForecastTimeline(data, true);
  const runs = useMemo(() => data.frames.map(({ ts }) => archive?.days[timelineDay(ts)]), [archive, data]);
  const pointsAt = useCallback<FramePoints>((frame, head) => {
    const id = runs[frame];
    // A daily forecast stays current across subdaily frames without multiplying the same alerts.
    if (!id || (frame < head && runs[frame + 1] === id)) return [];
    return (archive?.runs[id]?.points ?? []).map(coordinates => ({
      type: 'Feature', geometry: { type: 'Point', coordinates }, properties: { f: frame, a: 1 },
    }));
  }, [archive, runs]);
  return <TimelineSeries map={map} frameCount={data.frameCount} pointsAt={pointsAt} style={FORECAST} />;
}

export function TimelineMapLayer({ mapInstance, compare }: { mapInstance: maplibregl.Map | null; compare: boolean }) {
  const { data } = useFireTimelineQuery(true);
  const pointsAt = useCallback((frame: number) => data?.featuresByFrame[frame] ?? [], [data]);
  if (!data) return null;
  return <>
    <TimelineSeries map={mapInstance} frameCount={data.frameCount} pointsAt={pointsAt} style={OBSERVED} />
    {compare && <ForecastPoints map={mapInstance} data={data} />}
  </>;
}

