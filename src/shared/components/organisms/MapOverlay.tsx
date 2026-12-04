import { useDerivedMetrics } from '@/features/dashboard/hooks/useDerivedMetrics';
import { Flame, AlertTriangle } from 'lucide-react';
import { TimeWindowSelector } from '../molecules/TimeWindowSelector';
import { MapFiltersPanel } from '../molecules/MapFiltersPanel';
import { DisplayModeSelector } from '../molecules/DisplayModeSelector';
import { LastUpdateBadge } from '../molecules/LastUpdateBadge';
import { StatCard } from '../atoms/StatCard';
import type { ReactNode } from 'react';

export function MapOverlay({
  forecastStatus,
  timeline,
  historical = false,
  playingTimeline = false,
}: {
  forecastStatus?: ReactNode;
  timeline?: ReactNode;
  historical?: boolean;
  playingTimeline?: boolean;
}) {
  const { metrics, isFetching } = useDerivedMetrics();

  return (
    <div className="absolute top-0 left-0 w-full h-full pointer-events-none p-4 md:p-6 flex flex-col justify-between">
      {/* Top Floating Controls */}
      <div className={`flex justify-between items-start pointer-events-none ${forecastStatus ? 'max-sm:flex-col max-sm:gap-2' : ''}`}>
        {/* Left Side: Last database update (spinner while fetching) */}
        <div className="relative z-10 has-[[data-forecast-controls]]:z-20 pointer-events-none flex flex-col items-start gap-2 max-sm:max-w-full [&>*]:pointer-events-auto">
          {!historical && <LastUpdateBadge isFetching={isFetching} />}
          {(!playingTimeline || historical) && forecastStatus}
        </div>

        {/* Right Side: Display Mode, Time Window and Map Filters */}
        {!historical && <div className={`relative z-10 pointer-events-auto flex flex-col items-end gap-2 ${forecastStatus ? 'max-sm:items-start' : ''}`}>
          {!playingTimeline && <DisplayModeSelector />}
          {!playingTimeline && <TimeWindowSelector />}
          <MapFiltersPanel />
        </div>}
      </div>

      {/* Bottom Floating HUD: KPI Dashboard + Timeline */}
      {!historical && (
        <div className="relative z-10 pointer-events-none w-full flex flex-col lg:flex-row lg:items-end gap-3">
          {!playingTimeline && <div className="pointer-events-auto w-full sm:w-80 shrink-0 space-y-3">
            <div className="p-4 rounded-[2rem] bg-black/50 backdrop-blur-2xl border border-white/10 shadow-2xl space-y-3">
              <div>
                <span className="text-[10px] font-extrabold uppercase tracking-widest text-white/50 block">
                  Focos no Período
                </span>
                <div className="text-3xl font-black text-white tracking-tight flex items-baseline gap-2 mt-0.5">
                  {metrics.totalEvents}
                  <span className="text-sm font-semibold text-white/40 tracking-normal">
                    eventos de incêndio
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <StatCard
                  label="Anomalias"
                  value={metrics.totalAnomalies}
                  color="red"
                  icon={<Flame className="w-4 h-4" />}
                />
                <StatCard
                  label="FRP Máx"
                  value={metrics.maxFrp.toFixed(1)}
                  unit="MW"
                  color="orange"
                  icon={<AlertTriangle className="w-4 h-4" />}
                />
              </div>
            </div>
          </div>}

          {timeline && (
            <div className="pointer-events-auto flex-1 min-w-0 flex lg:justify-center">
              {timeline}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
