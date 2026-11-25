import type { RiskBounds } from '../api/risk-reader';

function longitude(value: number) {
  return value >= -180 && value <= 180 ? value : ((value + 180) % 360 + 360) % 360 - 180;
}

export function forecastViewport(west: number, south: number, east: number, north: number): RiskBounds | null {
  if (![west, south, east, north].every(Number.isFinite)) return null;
  const bottom = Math.max(-90, south);
  const top = Math.min(90, north);
  if (bottom >= top || west === east) return null;
  if (east - west >= 360) return [-180, bottom, 180, top];
  const left = longitude(west);
  const right = longitude(east);
  if (left === right || (left === 180 && right === -180)) return null;
  return [left, bottom, right, top];
}
