import { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { MapProvider, useMap } from 'react-map-gl/maplibre';
import { useQueryClient } from '@tanstack/react-query';
import { App } from '@/App';
import { JotaiProvider } from '@/app/providers/JotaiProvider';
import { QueryProvider } from '@/app/providers/QueryProvider';
import { observeMap } from './map-probe';
import '@/index.css';

export function MapObserver() {
  const maps = useMap();
  const client = useQueryClient();
  useEffect(() => {
    observeMap(maps.default?.getMap(), client);
    return () => observeMap(undefined, client);
  }, [maps.default, client]);
  return null;
}

createRoot(document.getElementById('root')!).render(
  <QueryProvider><JotaiProvider><MapProvider><App /><MapObserver /></MapProvider></JotaiProvider></QueryProvider>,
);
