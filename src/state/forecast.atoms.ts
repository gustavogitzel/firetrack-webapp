import { atom } from 'jotai';
import { env } from '@/core/config/env';
import type { RiskHorizon } from '@/features/risk/schemas/risk.schema';

export const enableRiskForecastAtom = atom(env.VITE_RISK_FORECAST_ENABLED && env.VITE_LOCAL_NATIONAL_FORECAST);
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
