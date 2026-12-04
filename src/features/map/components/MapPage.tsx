import Map, { Source, Layer, type MapLayerMouseEvent, type MapRef } from 'react-map-gl/maplibre';
import * as maplibregl from 'maplibre-gl';
import mapWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useState, useCallback, useMemo, useEffect, useRef, useSyncExternalStore } from 'react';
import { useAtom, useAtomValue } from 'jotai';
import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import { Loader2 } from 'lucide-react';
import { MapContext } from '../hooks/useMapInstance';
import { selectedEventIdAtom, mapFlyToTargetAtom } from '@/state/selection.atoms';
import {
  baseMapStyleAtom,
  enableClusteringAtom,
  enableHeatmapAtom,
  enableRegionRiskMapAtom,
  mapDisplayModeAtom,
  HOTSPOTS_MAX_HOURS,
  telemetryFiltersAtom,
} from '@/state/filters.atoms';
import { useFireEventsQuery } from '@/features/telemetry/api/useFireEventsQuery';
import { useHotspotsQuery } from '@/features/telemetry/api/useHotspotsQuery';
import { periodParams } from '@/features/telemetry/utils/period';
import type { HotspotProperties } from '@/features/telemetry/schemas/telemetry.schema';
import { HOTSPOT_SOURCE_COLORS, HOTSPOT_SOURCE_LABELS } from '@/features/telemetry/utils/hotspot-labels';
import { HotspotPopup } from '@/shared/components/molecules/HotspotPopup';
import { toGeoJsonFeatureCollection } from '@/features/spatial/utils/geojson-transformers';
import { toAdaptiveRiskGeoJson } from '@/features/spatial/utils/adaptive-risk-geojson';
import { Sidebar } from '@/shared/components/organisms/Sidebar';
import { MapOverlay } from '@/shared/components/organisms/MapOverlay';
import { FireEventDetailPanel } from '@/shared/components/organisms/FireEventDetailPanel';
import { IncidentsListPanel } from '@/shared/components/organisms/IncidentsListPanel';
import { MapLayersPanel } from '@/shared/components/organisms/MapLayersPanel';
import { AnalyticsPanel } from '@/shared/components/organisms/AnalyticsPanel';
import { SyncControlPanel } from '@/shared/components/organisms/SyncControlPanel';
import { StreetViewModal } from '@/shared/components/organisms/StreetViewModal';
import { WeatherRiskPanel } from '@/shared/components/organisms/WeatherRiskPanel';
import { AlertsHubPanel } from '@/shared/components/organisms/AlertsHubPanel';
import { TimelineScroller } from '@/shared/components/organisms/TimelineScroller';
import { useForecastMapLayer } from '../hooks/useForecastMapLayer';
import { FORECAST_POINT_LAYER_ID, ForecastGridLayer, ForecastPointLayer } from '@/features/risk/components/ForecastLayers';
import { ForecastControls } from '@/features/risk/components/ForecastControls';
import { env } from '@/core/config/env';
import { useLocalNationalForecast } from '@/features/risk/api/useLocalNationalForecast';
import { LocalForecastSummary, LocalNationalControls, LocalNationalLayer, NATIONAL_ALERT_CLUSTER, NATIONAL_ALERT_POINT, NATIONAL_ALERT_SOURCE } from '@/features/risk/components/LocalNationalForecast';
import { useNationalHistory, useNationalObservations, brasiliaToday } from '@/features/risk/api/useNationalHistory';
import { formatNationalTime, historyTime } from '@/features/risk/utils/local-forecast-format';
import { summarizeCellDetections } from '@/features/risk/utils/cell-detections';
import { brazilStates } from '@/features/spatial/utils/brazil-states';
import { ForecastStateExplorer } from '@/features/risk/components/ForecastStateExplorer';
import { groupStateCells, type ExplorerCell } from '@/features/risk/utils/forecast-state-cells';
import { NationalHistoryControls } from '@/features/risk/components/NationalHistoryControls';
import { enableRiskForecastAtom } from '@/state/forecast.atoms';
import { timelineActiveAtom, timelineForecastsAtom } from '@/state/timeline.atoms';
import { MapPointLayers } from './MapPointLayers';
import { TimelineMapLayer } from './TimelineMapLayer';
import { LocalForecastDetailPanel } from '@/features/risk/components/LocalForecastDetailPanel';
import { ForecastCellDetail, ForecastCellPopup } from '@/shared/components/molecules/ForecastCellPopup';

maplibregl.setWorkerUrl(mapWorkerUrl);

// 1. Dark Matter (Carto)
const DARK_STYLE = 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json';

// 2. Satellite (Esri World Imagery Raster)
const SATELLITE_STYLE: any = {
  version: 8,
  sources: {
    'esri-satellite': {
      type: 'raster',
      tiles: [
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      ],
      tileSize: 256,
      attribution: 'Esri, Maxar, Earthstar Geographics',
    },
  },
  layers: [
    {
      id: 'background-base',
      type: 'background',
      paint: {
        'background-color': '#09090b',
      },
    },
    {
      id: 'esri-satellite-layer',
      type: 'raster',
      source: 'esri-satellite',
      minzoom: 0,
      maxzoom: 19,
      paint: {
        'raster-fade-duration': 300,
      },
    },
  ],
};

// 3. Topographic / Outdoors (OpenTopoMap Raster)
const TOPO_STYLE: any = {
  version: 8,
  sources: {
    'opentopomap': {
      type: 'raster',
      tiles: ['https://tile.opentopomap.org/{z}/{x}/{y}.png'],
      tileSize: 256,
      attribution: 'Map data © OpenStreetMap contributors, SRTM | Map style © OpenTopoMap',
    },
  },
  layers: [
    {
      id: 'background-base',
      type: 'background',
      paint: {
        'background-color': '#09090b',
      },
    },
    {
      id: 'opentopomap-layer',
      type: 'raster',
      source: 'opentopomap',
      minzoom: 0,
      maxzoom: 17,
      paint: {
        'raster-fade-duration': 300,
      },
    },
  ],
};

const INITIAL_VIEW = { longitude: -52, latitude: -11, zoom: 4.5 };
const BRAZIL_BOUNDS: [[number, number], [number, number]] = [[-74, -34], [-34, 6]];
const OVERLAY_PADDING = { top: 90, bottom: 230, left: 60, right: 340 };
const compactViewport = typeof window !== 'undefined' ? window.matchMedia('(max-width: 639px)') : null;

function subscribeViewport(onChange: () => void) {
  compactViewport?.addEventListener('change', onChange);
  return () => compactViewport?.removeEventListener('change', onChange);
}

const isCompact = () => compactViewport?.matches ?? false;

const MAP_STYLES: Record<string, any> = {
  dark: DARK_STYLE,
  satellite: SATELLITE_STYLE,
  streets: TOPO_STYLE,
};

export function MapPage() {
  const [mapInstance, setMapInstance] = useState<maplibregl.Map | null>(null);
  const bindMap = useCallback((ref: MapRef | null) => setMapInstance(ref?.getMap() ?? null), []);
  const forecast = useForecastMapLayer(mapInstance);
  const timelineActive = useAtomValue(timelineActiveAtom);
  const history = useNationalHistory(useAtomValue(enableRiskForecastAtom) && env.VITE_RISK_FORECAST_ENABLED && env.VITE_LOCAL_NATIONAL_FORECAST);
  const national = useLocalNationalForecast(history.active ? history.picked : undefined);
  const forecastsRequested = useAtomValue(timelineForecastsAtom);
  const showNational = !timelineActive && !!national.data && (!history.active || history.layer !== 'observed');
  const [explorerUf, setExplorerUf] = useState('');
  const [nationalSelection, setNationalSelection] = useState<{ run: string; uf: string; cellNo: number; detail: boolean } | null>(null);
  const nationalDetailsButton = useRef<HTMLButtonElement>(null);
  const drawerTrigger = useRef<HTMLButtonElement>(null);
  const nationalRun = national.data?.metadata.run_id;
  useEffect(() => {
    setNationalSelection(previous => previous?.run === nationalRun ? previous : null);
  }, [nationalRun]);
  const activeNationalCell = showNational && nationalSelection?.run === national.data?.metadata.run_id
    ? national.data?.features.find(({ properties: p }) => p.uf === nationalSelection?.uf && p.cell_no === nationalSelection?.cellNo) : undefined;
  const observations = useNationalObservations(history, national.data?.metadata, !!activeNationalCell);
  const [forecastLongitude, forecastLatitude] = activeNationalCell?.properties.marker.coordinates ?? [];
  useEffect(() => {
    if (mapInstance && forecastLongitude !== undefined && forecastLatitude !== undefined) {
      mapInstance.flyTo({ center: [forecastLongitude, forecastLatitude], zoom: Math.max(8, mapInstance.getZoom()), duration: 650 });
    }
  }, [mapInstance, forecastLongitude, forecastLatitude]);
  const compact = useSyncExternalStore(subscribeViewport, isCompact);
  const showDetailPanel = forecast.textSelection || compact;
  const forecastControlsButton = useRef<HTMLButtonElement>(null);
  const { metadata: forecastMetadata, select: selectForecast } = forecast;
  const [isTilesLoading, setIsTilesLoading] = useState(true);
  const [currentZoom, setCurrentZoom] = useState(4.5);
  const [, setSelectedEventId] = useAtom(selectedEventIdAtom);
  const [flyToTarget, setFlyToTarget] = useAtom(mapFlyToTargetAtom);

  const [baseMapStyle] = useAtom(baseMapStyleAtom);
  const [enableClustering] = useAtom(enableClusteringAtom);
  const [enableHeatmap] = useAtom(enableHeatmapAtom);
  const [enableRegionRiskMap] = useAtom(enableRegionRiskMapAtom);
  const [liveDisplayMode] = useAtom(mapDisplayModeAtom);
  const displayMode = history.active ? (history.layer === 'forecast' ? 'forecast' : 'hotspots') : liveDisplayMode;
  const [selectedHotspot, setSelectedHotspot] = useState<{
    longitude: number;
    latitude: number;
    properties: HotspotProperties;
    fromExplorer?: boolean;
    details?: boolean;
  } | null>(null);

  const filters = useAtomValue(telemetryFiltersAtom);
  const eventsQuery = useFireEventsQuery(!timelineActive);
  const fireEvents = eventsQuery.data;
  const geojsonData = useMemo(() => fireEvents ? toGeoJsonFeatureCollection(fireEvents) : null, [fireEvents]);
  const liveHotspots = useHotspotsQuery(!timelineActive && !history.active && displayMode === 'hotspots');
  const hotspots = history.active ? observations.data?.detections : liveHotspots.data;
  const historicalHit = history.active && selectedHotspot
    ? observations.data?.detections.features.find(f => f.properties.id === selectedHotspot.properties.id)?.properties : undefined;
  const observedForecastCell = historicalHit && national.data?.features.find(({ properties: p }) =>
    p.uf === historicalHit.uf && p.cell_no === historicalHit.cell_no);
  const explorerForecast = selectedHotspot?.fromExplorer && showNational && historicalHit?.alert &&
    (historicalHit.prospective || observations.data?.reconstructed) ? observedForecastCell : undefined;
  const summaryCell = activeNationalCell ?? explorerForecast;
  const livePoints = liveDisplayMode === 'events' ? geojsonData : liveHotspots.data;
  const mapCount = useMemo(() => {
    if (history.active || !summaryCell || !livePoints) return null;
    return livePoints.features.reduce((sum, point) =>
      sum + Number(booleanPointInPolygon(point.geometry.coordinates, summaryCell.geometry)), 0);
  }, [history.active, summaryCell, livePoints]);
  let mapActivityLabel: string | undefined;
  if (!history.active && summaryCell) {
    const events = liveDisplayMode === 'events';
    if (mapCount === null) {
      const error = events ? eventsQuery.isError : liveHotspots.isError;
      mapActivityLabel = error ? 'Contagem do mapa indisponível' : 'Consultando pontos do mapa…';
    } else {
      const period = periodParams(filters, events ? Infinity : HOTSPOTS_MAX_HOURS);
      const windowLabel = period.hours != null ? 'últimas ' + period.hours + ' h'
        : historyTime(period.start_time) + ' a ' + historyTime(period.end_time);
      const unit = events ? 'evento' : 'foco';
      mapActivityLabel = mapCount.toLocaleString('pt-BR') + ' ' + unit + (mapCount === 1 ? '' : 's') + ' no mapa · ' + windowLabel;
    }
  }
  const showObservation = !!historicalHit && !summaryCell;
  const cellUf = activeNationalCell?.properties.uf ?? historicalHit?.uf;
  const cellNo = activeNationalCell?.properties.cell_no ?? historicalHit?.cell_no;
  const sourceFilter = history.active ? history.source : '';
  const scope = showObservation ? 'observation' : history.active ? 'forecast' : 'live-forecast';
  const cellDetections = useMemo(() =>
    observations.data && cellUf && cellNo != null
      ? summarizeCellDetections(observations.data, cellUf, cellNo, sourceFilter, scope) : undefined,
    [observations.data, cellUf, cellNo, sourceFilter, scope]);
  const detectionsLabel = cellDetections?.label ?? (observations.isError ? 'Detecções indisponíveis' : 'Consultando detecções…');
  const setHotspotDetails = (details: boolean) => setSelectedHotspot(previous => previous && { ...previous, details });
  function openCellDetails() {
    drawerTrigger.current = document.activeElement instanceof HTMLButtonElement ? document.activeElement : nationalDetailsButton.current;
    if (historicalHit) setHotspotDetails(true);
    else setNationalSelection(previous => previous && { ...previous, detail: true });
  }
  const closeNationalSummary = () => { setNationalSelection(null); setSelectedHotspot(null); };
  function openFireEvent(eventId: string) {
    closeNationalSummary();
    setSelectedEventId(eventId);
  }
  const nationalSummary = national.data && summaryCell && (
    <LocalForecastSummary data={national.data} selected={summaryCell} detailsButton={nationalDetailsButton} detectionsLabel={detectionsLabel}
      mapActivityLabel={mapActivityLabel} onDetails={openCellDetails}
      onClose={closeNationalSummary} />
  );
  let historicalMatch: string | undefined;
  if (historicalHit) {
    if (historicalHit.cell_no === null) historicalMatch = 'Fora da grade de células';
    else if (!history.picked) historicalMatch = historicalHit.uf + ' · célula ' + historicalHit.cell_no + ' · sem previsão arquivada';
    else {
      const result = historicalHit.prospective || observations.data?.reconstructed ? (historicalHit.alert ? 'com alerta' : 'sem alerta') : 'anterior ao cálculo';
      historicalMatch = historicalHit.uf + ' · célula ' + historicalHit.cell_no + ' · ' + result;
      if (historicalHit.alert && (historicalHit.prospective || observations.data?.reconstructed) && cellDetections)
        historicalMatch += ' · ' + cellDetections.label;
    }
  }
  useEffect(() => {
    setSelectedHotspot(null);
    setNationalSelection(null);
    setSelectedEventId(null);
  }, [history.active, history.day, history.picked, history.source, history.full, setSelectedEventId]);

  const chooseState = useCallback((uf: string) => {
    setExplorerUf(uf);
    setSelectedHotspot(null);
    setNationalSelection(null);
    setSelectedEventId(null);
    selectForecast(null);
    if (!mapInstance) return;
    const canvas = mapInstance.getContainer().getBoundingClientRect();
    const menu = mapInstance.getContainer().parentElement?.querySelector('[data-forecast-controls]')?.getBoundingClientRect();
    const padding = { top: 24, right: 24, bottom: 24, left: 24 };
    if (menu && canvas.width >= 650) padding.left = Math.min(menu.right - canvas.left + 16, canvas.width * 0.42);
    else if (menu) padding.top = Math.min(menu.bottom - canvas.top + 48, canvas.height * 0.55);
    mapInstance.fitBounds(brazilStates[uf]?.bounds ?? BRAZIL_BOUNDS, { padding, duration: 650 });
  }, [mapInstance, selectForecast, setSelectedEventId]);

  const chooseNational = useCallback((uf: string, cellNo: number) => {
    if (!national.data) return;
    setExplorerUf(uf);
    setNationalSelection({ run: national.data.metadata.run_id, uf, cellNo, detail: false });
    setSelectedHotspot(null);
    setSelectedEventId(null);
  }, [national.data, setSelectedEventId]);

  const exploreDetections = history.active;
  const stateCells = useMemo(() => groupStateCells(national.data, observations.data, exploreDetections),
    [national.data, observations.data, exploreDetections]);
  const linkedEvent = historicalHit
    ? historicalHit.fire_event_id
    : activeNationalCell && stateCells.get(activeNationalCell.properties.uf)?.get(activeNationalCell.properties.cell_no)?.detection?.properties.fire_event_id;
  const openLinkedEvent = linkedEvent ? () => openFireEvent(linkedEvent) : undefined;
  function chooseExplorerCell(cell: ExplorerCell) {
    if (!cell.detection) {
      chooseNational(explorerUf, cell.number);
      return;
    }
    const { geometry, properties } = cell.detection;
    const [longitude, latitude] = geometry.coordinates;
    setNationalSelection(null);
    setSelectedEventId(null);
    setSelectedHotspot({ longitude, latitude, properties, fromExplorer: true });
    const marker = showNational && cell.alert ? national.data?.features.find(({ properties: p }) => p.uf === explorerUf && p.cell_no === cell.number)?.properties.marker : undefined;
    mapInstance?.flyTo({ center: marker?.coordinates ?? [longitude, latitude], zoom: Math.max(9, mapInstance.getZoom()), duration: 650 });
  }

  const hasRegionFilter = Boolean(filters.state || filters.municipality || filters.biome);
  const regionKey = hasRegionFilter
    ? [filters.state, filters.municipality, filters.biome, displayMode].join('|')
    : '';
  const fittedRegionRef = useRef(regionKey);

  useEffect(() => {
    if (history.active || !mapInstance || fittedRegionRef.current === regionKey) return;

    const points =
      displayMode === 'hotspots'
        ? hotspots?.features.map((f) => f.geometry.coordinates)
        : fireEvents?.map((e) => [e.centroid.longitude, e.centroid.latitude] as [number, number]);
    if (!points) return;

    fittedRegionRef.current = regionKey;

    if (!hasRegionFilter) {
      mapInstance.flyTo({ center: [INITIAL_VIEW.longitude, INITIAL_VIEW.latitude], zoom: INITIAL_VIEW.zoom, duration: 1200 });
      return;
    }
    if (points.length === 0) return;

    const bounds = new maplibregl.LngLatBounds(points[0], points[0]);
    points.forEach((point) => bounds.extend(point));
    mapInstance.fitBounds(bounds, { padding: OVERLAY_PADDING, maxZoom: 9, duration: 1200 });
  }, [mapInstance, regionKey, hasRegionFilter, displayMode, hotspots, fireEvents, history.active]);

  const stateRiskGeoJson = useMemo(() => {
    if (!fireEvents) return null;
    return toAdaptiveRiskGeoJson(fireEvents, currentZoom);
  }, [fireEvents, currentZoom]);

  // Handle map flyTo when a location target is set
  useEffect(() => {
    if (flyToTarget && mapInstance) {
      mapInstance.flyTo({
        center: [flyToTarget.longitude, flyToTarget.latitude],
        zoom: flyToTarget.zoom ?? 9,
        pitch: flyToTarget.pitch ?? 0,
        bearing: flyToTarget.bearing ?? 0,
        duration: 1800,
        essential: true,
      });
      // Clear target after flying
      setFlyToTarget(null);
    }
  }, [flyToTarget, mapInstance, setFlyToTarget]);

  const handleMapClick = useCallback(
    (e: MapLayerMouseEvent) => {
      const nationalHit = e.features?.find(f => f.source === NATIONAL_ALERT_SOURCE);
      if (nationalHit?.layer.id === NATIONAL_ALERT_POINT) {
        const { run_id, uf, cell_no } = nationalHit.properties;
        if (run_id === nationalRun) {
          selectForecast(null);
          chooseNational(uf, cell_no);
        }
        return;
      }
      const point = e.features?.find(feature => feature.layer.id === FORECAST_POINT_LAYER_ID);
      if (point) {
        const properties = point.properties;
        const publication = forecastMetadata;
        if (publication && properties.run_id === publication.run_id && properties.grid_version === publication.grid_version
          && properties.horizon_hours === publication.horizon_hours && typeof properties.cell_id === 'string') {
          selectForecast({
            run_id: publication.run_id, grid_version: publication.grid_version,
            horizon_hours: publication.horizon_hours, cell_id: properties.cell_id, anchorLongitude: e.lngLat.lng,
          });
          setSelectedHotspot(null);
          setSelectedEventId(null);
          setNationalSelection(null);
        }
        return;
      }
      selectForecast(null);
      setNationalSelection(null);
      const feature = nationalHit ?? e.features?.[0];
      if (!feature) return;
      const clusterId = feature.properties?.cluster_id;

      // Handle Cluster Click -> Zoom in
      if (clusterId !== undefined && mapInstance) {
        if (nationalHit) {
          setSelectedEventId(null);
          setSelectedHotspot(null);
        }
        const source = mapInstance.getSource<maplibregl.GeoJSONSource>(feature.source);
        if (source && typeof source.getClusterExpansionZoom === 'function') {
          source.getClusterExpansionZoom(clusterId).then((zoom: number) => {
            if (mapInstance.getSource(feature.source) !== source) return;
            const geom = feature.geometry as GeoJSON.Point;
            mapInstance.easeTo({
              center: geom.coordinates as [number, number],
              zoom: zoom + 0.5,
              duration: 600,
            });
          }).catch((error: Error) => {
            if (mapInstance.getSource(feature.source) === source) mapInstance.fire(new maplibregl.ErrorEvent(error));
          });
        }
        return;
      }

      // Handle Hotspot Click -> Show detection popup
      if (feature.layer.id === 'hotspot-point') {
        const geom = feature.geometry as GeoJSON.Point;
        if (brazilStates[feature.properties?.uf]) setExplorerUf(feature.properties.uf);
        setSelectedHotspot({
          longitude: geom.coordinates[0],
          latitude: geom.coordinates[1],
          properties: feature.properties as HotspotProperties,
        });
        return;
      }

      // Handle Individual Point Click -> Select Event
      const eventId = feature.properties?.id as string;
      if (eventId) {
        setSelectedEventId(eventId);
      }
    },
    [mapInstance, setSelectedEventId, forecastMetadata, selectForecast, nationalRun, chooseNational],
  );

  const interactiveLayerIds = useMemo(() => {
    if (timelineActive) return [];
    const ids = displayMode === 'hotspots' ? ['hotspot-clusters', 'hotspot-point'] : displayMode === 'events' ? ['unclustered-fire-point'] : [];
    if (displayMode === 'events' && enableClustering) {
      ids.push('fire-clusters');
    }
    if (forecast.data) ids.push(FORECAST_POINT_LAYER_ID);
    if (showNational) {
      ids.push(NATIONAL_ALERT_POINT);
      if (enableClustering) ids.push(NATIONAL_ALERT_CLUSTER);
    }
    return ids;
  }, [timelineActive, enableClustering, displayMode, forecast.data, showNational]);

  const explorer = <ForecastStateExplorer uf={explorerUf} cells={stateCells}
    selected={activeNationalCell?.properties.cell_no ?? historicalHit?.cell_no} observed={exploreDetections}
    pending={(national.pending && (!history.active || !!history.picked)) || (history.active && history.issues.isLoading) || (exploreDetections && observations.isLoading)}
    onState={chooseState} onCell={chooseExplorerCell} onDetails={history.active ? openCellDetails : undefined} />;
  return (
    <MapContext.Provider value={mapInstance}>
      <div className="relative w-screen h-screen overflow-hidden bg-neutral-950 flex">
        {/* Atomic Design Sidebar */}
        <Sidebar />

        {/* Map Container */}
        <div className="relative flex-1 h-full overflow-hidden bg-neutral-950">
          {/* Top Center Tile Loading Indicator */}
          {isTilesLoading && (
            <div className="absolute top-6 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2.5 px-4 py-2 rounded-2xl bg-black/70 backdrop-blur-2xl border border-white/15 text-white shadow-2xl transition-all duration-300 pointer-events-none select-none">
              <Loader2 className="w-4 h-4 text-red-400 animate-spin" />
              <span className="text-xs font-bold tracking-wide">
                Carregando mapa & camada orbital...
              </span>
            </div>
          )}

          {/* Map Overlay HUD */}
          <MapOverlay
            historical={history.active}
            playingTimeline={timelineActive}
            timeline={!history.active ? <TimelineScroller forecastsAvailable={national.enabled} /> : undefined}
            forecastStatus={national.enabled ? (
            history.active ? <NationalHistoryControls history={history} explorer={explorer} result={observations.data}
              failed={observations.isError || (!!history.picked && !national.pending && !national.data)} /> :
              <LocalNationalControls data={national.data} pending={national.pending} explorer={explorer}
                openHistory={() => history.navigate(brasiliaToday())} />
          ) : forecast.enabled && (
            <ForecastControls
              horizon={forecast.horizon} onHorizonChange={forecast.setHorizon}
              historicalRunId={forecast.historicalRunId} suggestedRunId={forecast.suggestedRunId}
              onRunChange={forecast.setRun}
              metadata={forecast.metadata} run={forecast.run} headChanged={forecast.headChanged}
              message={forecast.message} retry={forecast.retry} nextExpectedUpdate={forecast.nextExpectedUpdate}
              cells={forecast.cells} selectedCellId={forecast.cell?.id} triggerRef={forecastControlsButton}
              onCellChange={id => {
                setSelectedEventId(null);
                setSelectedHotspot(null);
                forecast.selectCell(id);
              }}
            />
          )} />
          {compact && nationalSummary && <div className="absolute inset-x-2 top-1/2 z-30 mx-auto w-fit max-w-[calc(100%-1rem)] -translate-y-1/2">{nationalSummary}</div>}
          {showDetailPanel && forecast.cell && forecast.metadata && (
            <div className="absolute inset-x-2 top-1/2 z-20 mx-auto w-fit max-w-[calc(100%-1rem)] -translate-y-1/2 sm:inset-x-auto sm:left-6">
              <ForecastCellDetail cell={forecast.cell} metadata={forecast.metadata} focusOnOpen
                onClose={() => {
                  forecast.select(null);
                  const origin = forecast.textSelection ? forecastControlsButton.current : mapInstance?.getCanvas();
                  origin?.focus({ preventScroll: true });
                }} />
            </div>
          )}

          {/* Side Drawer Panels */}
          <IncidentsListPanel />
          <WeatherRiskPanel />
          <AlertsHubPanel />
          <MapLayersPanel />
          <AnalyticsPanel />
          <SyncControlPanel />
          <FireEventDetailPanel />
          {(nationalSelection?.detail || selectedHotspot?.details) && summaryCell && national.data &&
            <LocalForecastDetailPanel selected={summaryCell} metadata={national.data.metadata}
              mapActivityLabel={mapActivityLabel}
              comparison={observations.data} detections={cellDetections} detectionsLabel={detectionsLabel} returnFocus={drawerTrigger} onOpenLinkedEvent={openLinkedEvent}
              onClose={() => explorerForecast ? setHotspotDetails(false) : setNationalSelection(previous => previous && { ...previous, detail: false })} />}
          {selectedHotspot?.details && historicalHit && showObservation &&
            <LocalForecastDetailPanel observation={historicalHit} selected={observedForecastCell} metadata={national.data?.metadata}
              comparison={observations.data} detections={cellDetections} detectionsLabel={detectionsLabel} returnFocus={drawerTrigger} onOpenLinkedEvent={openLinkedEvent}
              onClose={() => setHotspotDetails(false)} />}
          <StreetViewModal />

          {/* MapLibre GL Map */}
          <Map
            ref={bindMap}
            mapLib={maplibregl as any}
            initialViewState={env.VITE_LOCAL_NATIONAL_FORECAST ? { bounds: BRAZIL_BOUNDS, fitBoundsOptions: { padding: 45 } } : {
              ...INITIAL_VIEW,
              pitch: 0,
              bearing: 0,
            }}
            style={{ width: '100%', height: '100%' }}
            mapStyle={MAP_STYLES[baseMapStyle]}
            dragPan={true}
            scrollZoom={true}
            onLoad={(e) => {
              try {
                // Enable tile cache for smoother zooming
                (e.target as any).setMaxTileCacheSize?.(150);
              } catch (_) {}
            }}
            onRender={(e) => {
              const isLoaded = e.target.areTilesLoaded();
              if (!isLoaded && !isTilesLoading) {
                setIsTilesLoading(true);
              } else if (isLoaded && isTilesLoading) {
                setIsTilesLoading(false);
              }
            }}
            onIdle={() => setIsTilesLoading(false)}
            onZoomEnd={(e) => setCurrentZoom(e.target.getZoom())}
            onClick={handleMapClick}
            interactiveLayerIds={interactiveLayerIds}
            cursor="pointer"
          >
            {/* 0. Region Risk Choropleth Fill Layer (Green/Yellow/Orange/Red State Polygons) */}
            {!history.active && enableRegionRiskMap && stateRiskGeoJson && (
              <Source id="state-risk-polygons" type="geojson" data={stateRiskGeoJson}>
                <Layer
                  id="state-risk-fill"
                  type="fill"
                  paint={{
                    'fill-color': ['get', 'risk_color'],
                    'fill-opacity': 0.38,
                  }}
                />
                <Layer
                  id="state-risk-border"
                  type="line"
                  paint={{
                    'line-color': ['get', 'risk_color'],
                    'line-width': 1.8,
                    'line-opacity': 0.7,
                  }}
                />
              </Source>
            )}

            {!timelineActive && forecast.data && forecast.metadata && (
              <ForecastGridLayer data={forecast.data} selectedCellId={forecast.cell?.id} attribution={forecast.metadata.attribution} />
            )}

            {!timelineActive && displayMode === 'hotspots' && hotspots && (
              <Source
                id="hotspots"
                type="geojson"
                data={hotspots}
                cluster={true}
                clusterMaxZoom={12}
                clusterRadius={40}
              >
                <Layer
                  id="hotspot-clusters"
                  type="circle"
                  filter={['has', 'point_count']}
                  paint={{
                    'circle-color': [
                      'step',
                      ['get', 'point_count'],
                      '#f97316',
                      50,
                      '#ef4444',
                      500,
                      '#b91c1c',
                    ],
                    'circle-radius': ['step', ['get', 'point_count'], 14, 50, 20, 500, 28],
                    'circle-stroke-width': 2,
                    'circle-stroke-color': '#ffffff',
                    'circle-opacity': 0.9,
                  }}
                />
                <Layer
                  id="hotspot-cluster-count"
                  type="symbol"
                  filter={['has', 'point_count']}
                  layout={{
                    'text-field': '{point_count_abbreviated}',
                    'text-size': 11,
                    'text-allow-overlap': true,
                  }}
                  paint={{ 'text-color': '#ffffff' }}
                />
                <Layer
                  id="hotspot-point"
                  type="circle"
                  filter={['!', ['has', 'point_count']]}
                  paint={{
                    'circle-color': [
                      'match',
                      ['get', 'source'],
                      'NASA_FIRMS',
                      HOTSPOT_SOURCE_COLORS.NASA_FIRMS,
                      HOTSPOT_SOURCE_COLORS.INPE,
                    ],
                    'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, 3, 12, 7],
                    'circle-stroke-width': 1,
                    'circle-stroke-color': '#000000',
                    'circle-opacity': 0.95,
                  }}
                />
              </Source>
            )}

            {selectedHotspot && (history.active ? showObservation : displayMode === 'hotspots') && (
              <HotspotPopup
                {...selectedHotspot}
                properties={historicalHit ?? selectedHotspot.properties}
                onObservationDetails={historicalHit ? openCellDetails : undefined} detailsButton={nationalDetailsButton}
                comparisonLabel={historicalMatch} timeLabel={historicalHit && formatNationalTime(historicalHit.detected_at)}
                sourceLabel={historicalHit?.sources.map(id => HOTSPOT_SOURCE_LABELS[id] ?? id).join(' e ')}
                onClose={() => setSelectedHotspot(null)}
                onOpenEvent={openFireEvent}
              />
            )}

            {timelineActive && !history.active && <TimelineMapLayer mapInstance={mapInstance} compare={national.enabled && forecastsRequested} />}

            {!timelineActive && displayMode === 'events' && geojsonData && (
              <Source
                key={`fire-events-src-${enableClustering ? 'clustered' : 'unclustered'}`}
                id="fire-events"
                type="geojson"
                data={geojsonData}
                cluster={enableClustering}
                clusterMaxZoom={14}
                clusterRadius={50}
              >
                {/* 1. Heatmap Layer - Proportional Geographic Density */}
                {enableHeatmap && (
                  <Layer
                    id="fire-heatmap"
                    type="heatmap"
                    paint={{
                      'heatmap-weight': [
                        'interpolate',
                        ['linear'],
                        ['get', 'anomaly_count'],
                        1, 0.2,
                        10, 0.6,
                        50, 1.2
                      ],
                      'heatmap-intensity': [
                        'interpolate',
                        ['linear'],
                        ['zoom'],
                        0, 1,
                        6, 1.8,
                        10, 3.0
                      ],
                      'heatmap-color': [
                        'interpolate',
                        ['linear'],
                        ['heatmap-density'],
                        0, 'rgba(0, 0, 0, 0)',
                        0.15, 'rgba(34, 197, 94, 0.7)',   // Lime Green
                        0.4, 'rgba(234, 179, 8, 0.85)',   // Bright Yellow
                        0.65, 'rgba(249, 115, 22, 0.95)', // Vivid Orange
                        0.85, 'rgba(239, 68, 68, 1)',     // Bright Red
                        1, 'rgba(153, 27, 27, 1)'        // Dark Crimson Red
                      ],
                      'heatmap-radius': [
                        'interpolate',
                        ['linear'],
                        ['zoom'],
                        0, 8,
                        4, 14,
                        8, 22,
                        12, 32
                      ],
                      'heatmap-opacity': 0.85
                    }}
                  />
                )}

                <MapPointLayers kind="fire" source="fire-events" clustered={enableClustering} muted={enableHeatmap} />
              </Source>
            )}
            {!timelineActive && forecast.data && <ForecastPointLayer data={forecast.data} />}
            {showNational && national.data && <LocalNationalLayer data={national.data} selected={summaryCell} clustered={enableClustering}
              popup={compact ? undefined : nationalSummary}
              onClose={closeNationalSummary} />}
            {!timelineActive && !showDetailPanel && forecast.cell && forecast.coordinates && forecast.metadata && (
              <ForecastCellPopup
                cell={forecast.cell}
                coordinates={forecast.coordinates}
                metadata={forecast.metadata}
                onClose={() => forecast.select(null)}
              />
            )}
          </Map>
        </div>
      </div>
    </MapContext.Provider>
  );
}
