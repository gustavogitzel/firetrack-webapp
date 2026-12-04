import { useQuery } from '@tanstack/react-query';
import { useAtomValue } from 'jotai';
import { telemetryFiltersAtom } from '@/state/filters.atoms';
import { timelineSpanDaysAtom } from '@/state/timeline.atoms';
import { queryKeys } from '@/core/lib/query-keys';
import { apiClient } from '@/core/lib/api-client';

export interface FireTimelineFrameSummary {
  ts: number;
  events: number;
  anomalies: number;
}

export interface FireTimelineData {
  startTs: number;
  endTs: number;
  bucketHours: number;
  gridDeg: number;
  frameCount: number;
  totalEvents: number;
  totalAnomalies: number;
  maxFrameAnomalies: number;
  frames: FireTimelineFrameSummary[];
  featuresByFrame: GeoJSON.Feature<GeoJSON.Point>[][];
}

interface RawFireTimelineResponse {
  start_ts: number;
  end_ts: number;
  bucket_hours: number;
  grid_deg: number;
  frame_count: number;
  total_events: number;
  total_anomalies: number;
  frames: Array<[number, number, number]>;
  points: number[];
}

function indexTimelineResponse(raw: RawFireTimelineResponse): FireTimelineData {
  const frameCount = Math.max(1, raw.frame_count);
  const featuresByFrame: GeoJSON.Feature<GeoJSON.Point>[][] = Array.from(
    { length: frameCount },
    () => [],
  );

  const pts = raw.points;
  for (let i = 0; i < pts.length; i += 5) {
    const frameIdx = pts[i];
    if (frameIdx < 0 || frameIdx >= frameCount) continue;
    const lon = pts[i + 1];
    const lat = pts[i + 2];
    const anomalies = pts[i + 3];
    const events = pts[i + 4];
    featuresByFrame[frameIdx].push({
      type: 'Feature',
      geometry: {
        type: 'Point',
        coordinates: [lon, lat],
      },
      properties: {
        f: frameIdx,
        a: anomalies,
        e: events,
      },
    });
  }

  let maxFrameAnomalies = 1;
  const frames: FireTimelineFrameSummary[] = raw.frames.map(([ts, events, anomalies]) => {
    if (anomalies > maxFrameAnomalies) maxFrameAnomalies = anomalies;
    return { ts, events, anomalies };
  });

  return {
    startTs: raw.start_ts,
    endTs: raw.end_ts,
    bucketHours: raw.bucket_hours,
    gridDeg: raw.grid_deg,
    frameCount,
    totalEvents: raw.total_events,
    totalAnomalies: raw.total_anomalies,
    maxFrameAnomalies,
    frames,
    featuresByFrame,
  };
}

export function useFireTimelineQuery(enabled: boolean) {
  const filters = useAtomValue(telemetryFiltersAtom);
  const spanDays = useAtomValue(timelineSpanDaysAtom);

  const params = {
    days: filters.dateRange ? undefined : spanDays,
    start_time: filters.dateRange ? `${filters.dateRange.start}T00:00:00-03:00` : undefined,
    end_time: filters.dateRange ? `${filters.dateRange.end}T23:59:59-03:00` : undefined,
    brasilia: 'true',
    state: filters.state ?? undefined,
    municipality: filters.municipality || undefined,
    biome: filters.biome ?? undefined,
    satellite: filters.satellite ?? undefined,
  };

  return useQuery({
    queryKey: queryKeys.telemetry.timeline(params),
    queryFn: async ({ signal }): Promise<FireTimelineData> => {
      const response = await apiClient.get<RawFireTimelineResponse>('/api/v1/fire-events/timeline', {
        params, signal, timeout: 90_000,
      });
      return indexTimelineResponse(response.data);
    },
    enabled,
    staleTime: 1000 * 60 * 5,
    gcTime: 1000 * 60 * 15,
    refetchOnWindowFocus: false,
  });
}

