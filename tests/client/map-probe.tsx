import type { Map as MapInstance } from 'maplibre-gl';
import type { QueryClient } from '@tanstack/react-query';

let map: MapInstance | undefined;
let queries: QueryClient;

export const getMap = () => map;
export const refreshRisk = () => queries.invalidateQueries({ queryKey: ['risk'] });

export function observeMap(instance: MapInstance | undefined, client: QueryClient) {
  map = instance;
  queries = client;
}
