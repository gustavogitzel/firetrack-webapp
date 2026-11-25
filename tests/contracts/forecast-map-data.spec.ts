import { expect, test } from '@playwright/test';
import type { RiskForecastCollection } from '../../src/features/risk/api/risk-reader';
import { riskForecastPageSchema } from '../../src/features/risk/schemas/risk.schema';
import { toForecastMapData } from '../../src/features/risk/utils/forecast-map-data';
import capture from '../fixtures/risk/forecasts-24.json' with { type: 'json' };

const collection = { ...riskForecastPageSchema.parse(capture), headChanged: false };
type CellGeometry = RiskForecastCollection['features'][number]['geometry'];
type Position = [number, number];

function rectangle(west: number, south: number, east: number, north: number): Position[] {
  return [[west, south], [east, south], [east, north], [west, north], [west, south]];
}

function cellPoint(geometry: CellGeometry) {
  const cell = { ...collection.features[0], geometry };
  return toForecastMapData({ ...collection, features: [cell] })?.points.features[0].geometry.coordinates;
}

test('retains the nine canonical geometries and assigns one identified interior marker to each', () => {
  const result = toForecastMapData(collection)!;
  expect(result.grid.features).toHaveLength(9);
  expect(result.points.features).toHaveLength(9);
  expect(new Set(result.points.features.map(point => point.id)).size).toBe(9);
  for (const [index, cell] of collection.features.entries()) {
    const grid = result.grid.features[index];
    const marker = result.points.features[index];
    expect(grid.geometry).toBe(cell.geometry);
    expect(grid.id).toBe(cell.id);
    expect(marker.id).toBe(cell.id);
    expect(marker.properties).toEqual(grid.properties);
    expect(marker.properties).toEqual({
      cell_id: cell.id,
      grid_version: cell.properties.grid_version,
      run_id: collection.metadata.run_id,
      horizon_hours: 24,
      class_label: cell.properties.class_label,
    });
    const polygon = cell.geometry.type === 'Polygon' ? cell.geometry.coordinates : cell.geometry.coordinates[0];
    const xs = polygon[0].map(([x]) => x);
    const ys = polygon[0].map(([, y]) => y);
    const [longitude, latitude] = marker.geometry.coordinates;
    expect(longitude).toBeGreaterThan(Math.min(...xs));
    expect(longitude).toBeLessThan(Math.max(...xs));
    expect(latitude).toBeGreaterThan(Math.min(...ys));
    expect(latitude).toBeLessThan(Math.max(...ys));
  }
  expect(toForecastMapData(structuredClone(collection))).toEqual(result);
});

test('uses longitude then latitude and places a concave marker inside the narrow arm', () => {
  const ring: Position[] = [[-62, 0], [-56, 0], [-56, 1], [-61, 1], [-61, 5],
    [-56, 5], [-56, 6], [-62, 6], [-62, 0]];
  const shape = { type: 'Polygon' as const, coordinates: [ring] };
  expect(cellPoint(shape)).toEqual([-61.5, 3]);
  expect(cellPoint({ ...shape, coordinates: [[...ring].reverse()] })).toEqual([-61.5, 3]);
});

test('excludes hole interiors and boundaries regardless of their winding', () => {
  const outer = rectangle(-60, 0, -50, 10);
  const hole = rectangle(-58, 2, -52, 8);
  expect(cellPoint({ type: 'Polygon', coordinates: [outer, hole] })).toEqual([-59, 5]);
  expect(cellPoint({ type: 'Polygon', coordinates: [outer, [...hole].reverse()] })).toEqual([-59, 5]);
});

test('interpolates sloping edges and keeps a split date-line marker on one component', () => {
  const triangle: Position[] = [[-51, -4], [-42, -4], [-48, 2], [-51, -4]];
  expect(cellPoint({ type: 'Polygon', coordinates: [triangle] })).toEqual([-47.25, -1]);
  const east = [rectangle(179, 0, 180, 1)];
  const west = [rectangle(-180, 0, -179, 1)];
  expect(cellPoint({ type: 'MultiPolygon', coordinates: [east, west] })).toEqual([-179.5, 0.5]);
});

test('chooses the largest net polygon area, breaking ties independently of component order', () => {
  const hollow = [rectangle(30, 0, 40, 10), rectangle(30.5, 0.5, 39.5, 9.5)];
  const solid = [rectangle(-58, 1, -53, 6)];
  const peer = [rectangle(-48, 1, -43, 6)];
  const geometry = { type: 'MultiPolygon' as const, coordinates: [hollow, solid, peer] };
  expect(cellPoint(geometry)).toEqual([-55.5, 3.5]);
  expect(cellPoint({ ...geometry, coordinates: [peer, solid, hollow] })).toEqual([-55.5, 3.5]);
});

test('keeps empty sources empty and never emits a partial collection for an unusable surface', () => {
  expect(toForecastMapData({ ...collection, features: [] })).toEqual({
    grid: { type: 'FeatureCollection', features: [] }, points: { type: 'FeatureCollection', features: [] },
  });
  const ring = rectangle(-60, 0, -50, 10);
  const geometry: CellGeometry = { type: 'Polygon', coordinates: [ring, ring] };
  const invalid = { ...collection.features[1], geometry };
  expect(toForecastMapData({ ...collection, features: [collection.features[0], invalid] })).toBeNull();
});
