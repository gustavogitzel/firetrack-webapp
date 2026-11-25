import { expect, test } from '@playwright/test';
import { forecastViewport } from '../../src/features/risk/utils/forecast-viewport';

test('normalizes wrapped map bounds without dropping the visible side of the antimeridian', () => {
  expect(forecastViewport(170, -10, 190, 20)).toEqual([170, -10, -170, 20]);
  expect(forecastViewport(-190, -10, -170, 20)).toEqual([170, -10, -170, 20]);
  expect(forecastViewport(310, -12, 325, -5)).toEqual([-50, -12, -35, -5]);
  expect(forecastViewport(-200, -95, 200, 95)).toEqual([-180, -90, 180, 90]);
  expect(forecastViewport(-180, 0, 180, 10)).toEqual([-180, 0, 180, 10]);
});

test('an invalid or empty viewport cannot issue an unrestricted forecast request', () => {
  expect(forecastViewport(NaN, 0, 10, 10)).toBeNull();
  expect(forecastViewport(3, 0, 3, 15)).toBeNull();
  expect(forecastViewport(3, 91, 7, 92)).toBeNull();
});
