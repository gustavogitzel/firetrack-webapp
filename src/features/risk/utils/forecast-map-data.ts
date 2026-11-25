import type { FeatureCollection } from 'geojson';
import type { RiskForecastCollection } from '../api/risk-reader';

type Cell = RiskForecastCollection['features'][number];
type Position = [number, number];
type CellPoint = { type: 'Point'; coordinates: Position };
type MapProperties = Pick<Cell['properties'], 'cell_id' | 'grid_version' | 'horizon_hours' | 'class_label'> & {
  run_id: string;
};

export type ForecastMapData = {
  grid: FeatureCollection<Cell['geometry'], MapProperties>;
  points: FeatureCollection<CellPoint, MapProperties>;
};

function ringArea(ring: Position[]) {
  const [originX, originY] = ring[0];
  let area = 0;
  for (let i = 1; i < ring.length - 1; i++) {
    const [x, y] = ring[i];
    const [nextX, nextY] = ring[i + 1];
    area += (x - originX) * (nextY - originY) - (nextX - originX) * (y - originY);
  }
  return Math.abs(area) / 2;
}

function interiorInterval(rings: Position[][]): Position | null {
  let south = Infinity;
  let north = -Infinity;
  for (const [, y] of rings[0]) {
    south = Math.min(south, y);
    north = Math.max(north, y);
  }
  const middle = (south + north) / 2;
  for (const ring of rings) {
    for (const [, y] of ring) {
      if (y <= middle) south = Math.max(south, y);
      else north = Math.min(north, y);
    }
  }
  const latitude = (south + north) / 2;
  if (!(south < latitude && latitude < north)) return null;

  const boundaries = new Map<number, number>();
  for (const [index, ring] of rings.entries()) {
    const crossings: number[] = [];
    for (let i = 1; i < ring.length; i++) {
      const [ax, ay] = ring[i - 1];
      const [bx, by] = ring[i];
      if ((ay > latitude) !== (by > latitude)) {
        crossings.push(ax + (bx - ax) * ((latitude - ay) / (by - ay)));
      }
    }
    crossings.sort((a, b) => a - b);
    if (crossings.length % 2 !== 0) return null;
    const weight = index === 0 ? 1 : -1;
    for (let i = 0; i < crossings.length; i += 2) {
      const [start, end] = [crossings[i], crossings[i + 1]];
      boundaries.set(start, (boundaries.get(start) ?? 0) + weight);
      boundaries.set(end, (boundaries.get(end) ?? 0) - weight);
    }
  }

  let interiorDepth = 0;
  let west = 0;
  let bestWidth = 0;
  let point: Position | null = null;
  for (const [east, change] of [...boundaries].sort(([a], [b]) => a - b)) {
    const width = east - west;
    if (interiorDepth > 0 && width > bestWidth) {
      const longitude = west + width / 2;
      if (west < longitude && longitude < east) {
        point = [longitude, latitude];
        bestWidth = width;
      }
    }
    interiorDepth += change;
    west = east;
  }
  return point;
}

function interiorPoint(geometry: Cell['geometry']): Position | null {
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  let bestArea = 0;
  let selected: Position | null = null;
  for (const rings of polygons) {
    if (!rings.length || rings.some(ring => ring.length < 4)) return null;
    const area = rings.reduce((total, ring, i) => total + (i === 0 ? 1 : -1) * ringArea(ring), 0);
    if (!(area > 0)) return null;
    if (area < bestArea) continue;
    const point = interiorInterval(rings);
    if (!point) return null;
    if (area > bestArea || !selected || point[0] < selected[0] || (point[0] === selected[0] && point[1] < selected[1])) {
      selected = point;
      bestArea = area;
    }
  }
  return selected;
}

export function toForecastMapData(collection: RiskForecastCollection): ForecastMapData | null {
  const grid: ForecastMapData['grid'] = { type: 'FeatureCollection', features: [] };
  const points: ForecastMapData['points'] = { type: 'FeatureCollection', features: [] };
  for (const { id, geometry, properties } of collection.features) {
    const coordinates = interiorPoint(geometry);
    if (!coordinates) return null;
    const { cell_id, grid_version, horizon_hours, class_label } = properties;
    const identity = { cell_id, grid_version, horizon_hours, class_label, run_id: collection.metadata.run_id };
    grid.features.push({ type: 'Feature', id, geometry, properties: identity });
    points.features.push({ type: 'Feature', id, geometry: { type: 'Point', coordinates }, properties: identity });
  }
  return { grid, points };
}
