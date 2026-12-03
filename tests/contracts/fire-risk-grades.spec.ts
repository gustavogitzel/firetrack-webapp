import { expect, test } from '@playwright/test';
import { calculateFireRisk, fireRiskGrades } from '../../src/features/telemetry/utils/fire-risk';

test('ordena os cinco níveis de propagação da regra existente', () => {
  for (const [temperature, humidity, wind, frp, grade] of [
    [20, 90, 0, 0, 1],
    [20, 50, 0, 0, 2],
    [20, 25, 0, 0, 3],
    [20, 25, 25, 0, 4],
    [20, 90, 0, 101, 5],
  ]) {
    const risk = calculateFireRisk(temperature, humidity, wind, frp);
    expect(risk && fireRiskGrades[risk.level]).toBe(grade);
  }
  expect(calculateFireRisk(30, null, 15, 100)).toBeNull();
  expect(calculateFireRisk(30, 25, 10, null)?.level).toBe('MUITO ALTO');
});
