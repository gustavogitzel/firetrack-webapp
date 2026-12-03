import type { NationalForecast } from '../api/useLocalNationalForecast';
import type { HistoryComparison } from '../api/useNationalHistory';

type Detection = HistoryComparison['detections']['features'][number];
export type ExplorerCell = { number: number; municipality?: string | null; alert: boolean; detection?: Detection };
export type StateCells = Map<string, Map<number, ExplorerCell>>;

export function groupStateCells(forecast?: NationalForecast, observations?: HistoryComparison, observed = false): StateCells {
  const states: StateCells = new Map();
  function cellsFor(uf: string) {
    let cells = states.get(uf);
    if (!cells) { cells = new Map(); states.set(uf, cells); }
    return cells;
  }
  if (observed) {
    for (const detection of observations?.detections.features ?? []) {
      const p = detection.properties;
      if (p.uf && p.cell_no !== null) cellsFor(p.uf).set(p.cell_no, {
        number: p.cell_no, municipality: p.municipality, alert: p.alert === true, detection,
      });
    }
  } else {
    for (const { properties: p } of forecast?.features ?? []) {
      cellsFor(p.uf).set(p.cell_no, { number: p.cell_no, municipality: p.municipality, alert: p.selected });
    }
  }
  return states;
}
