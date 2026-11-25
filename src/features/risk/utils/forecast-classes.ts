import type { RiskClass } from '../schemas/risk.schema';

export const forecastClasses = {
  low: { label: 'Baixo', color: '#22c55e' },
  moderate: { label: 'Moderado', color: '#eab308' },
  high: { label: 'Alto', color: '#f97316' },
  critical: { label: 'Crítico', color: '#ef4444' },
} as const satisfies Record<RiskClass, { label: string; color: string }>;
