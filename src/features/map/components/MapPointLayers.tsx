import { Layer } from 'react-map-gl/maplibre';

const colors = {
  fire: { core: '#f87171', glow: '#ef4444', clusters: ['#f97316', '#ef4444', '#b91c1c'] },
  'national-forecast': { core: '#c084fc', glow: '#a855f7', clusters: ['#9333ea', '#7e22ce', '#6b21a8'] },
} as const;

type Props = { kind: keyof typeof colors; source: string; clustered: boolean; muted?: boolean };

export function MapPointLayers({ kind, source, clustered, muted = false }: Props) {
  const { core, glow, clusters } = colors[kind];
  return <>
    {clustered && <>
      <Layer id={kind + '-clusters'} source={source} type="circle" filter={['has', 'point_count']} paint={{
        'circle-color': ['step', ['get', 'point_count'], clusters[0], 5, clusters[1], 20, clusters[2]],
        'circle-radius': ['step', ['get', 'point_count'], 16, 5, 22, 20, 30],
        'circle-stroke-width': 2, 'circle-stroke-color': '#ffffff', 'circle-opacity': muted ? 0.4 : 0.9,
      }} />
      <Layer id={kind + '-cluster-count'} source={source} type="symbol" filter={['has', 'point_count']}
        layout={{ 'text-field': '{point_count_abbreviated}', 'text-size': 12, 'text-allow-overlap': true }}
        paint={{ 'text-color': '#ffffff' }} />
    </>}
    <Layer id={'unclustered-' + kind + '-glow'} source={source} type="circle" filter={['!', ['has', 'point_count']]} paint={{
      'circle-color': glow, 'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, 8, 10, 24],
      'circle-opacity': muted ? 0.2 : 0.35, 'circle-blur': 1,
    }} />
    <Layer id={'unclustered-' + kind + '-point'} source={source} type="circle" filter={['!', ['has', 'point_count']]} paint={{
      'circle-color': core, 'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, 4, 10, 8],
      'circle-opacity': muted ? 0.5 : 0.95, 'circle-stroke-width': 1.5, 'circle-stroke-color': '#ffffff',
    }} />
  </>;
}
