import { atom } from 'jotai';
import type { RiskHorizon } from '@/features/risk/schemas/risk.schema';

export const enableRiskForecastAtom = atom(false);
export const forecastHorizonAtom = atom<RiskHorizon>(24);
export const historicalForecastRunAtom = atom<string | null>(null);

export type ForecastCellSelection = {
  run_id: string;
  grid_version: string;
  horizon_hours: RiskHorizon;
  cell_id: string;
  anchorLongitude?: number;
};

export const selectedForecastCellAtom = atom<ForecastCellSelection | null>(null);
