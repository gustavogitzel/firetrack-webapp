import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import { Play, Pause, RotateCcw, Calendar, Loader2, Radio, Sparkles } from 'lucide-react';
import { dateRangeAtom, telemetryFiltersAtom } from '@/state/filters.atoms';
import {
  TIMELINE_SPANS,
  TIMELINE_SPEEDS,
  TIMELINE_TRAILS,
  timelineActiveAtom,
  timelineCursorStore,
  timelineForecastsAtom,
  timelinePlayingAtom,
  timelineSpanDaysAtom,
  timelineSpeedAtom,
  timelineTrailFramesAtom,
} from '@/state/timeline.atoms';
import { useFireTimelineQuery } from '@/features/telemetry/api/useFireTimelineQuery';
import { timelineDay, useForecastTimeline } from '@/features/risk/api/useForecastTimeline';
import { formatDateRange } from '@/features/telemetry/utils/period';

const dateFormatter = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  timeZone: 'America/Sao_Paulo',
});

const dateTimeFormatter = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'America/Sao_Paulo',
});

const monthFormatter = new Intl.DateTimeFormat('pt-BR', {
  month: 'short',
  timeZone: 'America/Sao_Paulo',
});

function formatFrameTimestamp(tsSec: number, bucketHours: number): string {
  const dt = new Date(tsSec * 1000);
  return bucketHours < 24 ? dateTimeFormatter.format(dt) : dateFormatter.format(dt);
}

export function TimelineScroller({ forecastsAvailable = false }: { forecastsAvailable?: boolean }) {
  const [timelineActive, setTimelineActive] = useAtom(timelineActiveAtom);
  const [requested, setRequested] = useAtom(timelineForecastsAtom);
  const compare = timelineActive && forecastsAvailable && requested;
  const [spanDays, setSpanDays] = useAtom(timelineSpanDaysAtom);
  const [trailFrames, setTrailFrames] = useAtom(timelineTrailFramesAtom);
  const [speed, setSpeed] = useAtom(timelineSpeedAtom);
  const [isPlaying, setIsPlaying] = useAtom(timelinePlayingAtom);
  const dateRange = useAtomValue(dateRangeAtom);
  const filters = useAtomValue(telemetryFiltersAtom);
  const setDateRange = useSetAtom(dateRangeAtom);

  const cursorFrame = useSyncExternalStore(
    timelineCursorStore.subscribe,
    timelineCursorStore.getFrame,
    timelineCursorStore.getFrame,
  );

  const { data, isFetching, isError } = useFireTimelineQuery(timelineActive);
  const archive = useForecastTimeline(data, compare);

  const initializedDatasetRef = useRef<object | null>(null);
  useEffect(() => {
    if (!data || initializedDatasetRef.current === data) return;
    initializedDatasetRef.current = data;
    timelineCursorStore.setFrame(isPlaying ? 0 : data.frameCount - 1);
  }, [data, isPlaying]);

  useEffect(() => {
    if (!timelineActive || !isPlaying || !data || data.frameCount <= 1) return;

    const framesPerSecond = (data.frameCount > 120 ? 8 : 5) * speed;
    let lastTs = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const dt = Math.min((now - lastTs) / 1000, 0.1);
      lastTs = now;
      const current = timelineCursorStore.getFrame();
      let next = current + dt * framesPerSecond;
      if (next >= data.frameCount) {
        next = 0;
      }
      timelineCursorStore.setFrame(next);
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [timelineActive, isPlaying, data, speed]);

  const maxFrame = data ? Math.max(0, data.frameCount - 1) : 100;
  const clampedFrame = Math.max(0, Math.min(cursorFrame, maxFrame));
  const activeIndex = Math.floor(clampedFrame);
  const frame = data?.frames[activeIndex];
  const runId = frame && archive.data?.days[timelineDay(frame.ts)];
  const forecast = runId ? archive.data?.runs[runId] : undefined;

  const windowStats = useMemo(() => {
    if (!data || data.frames.length === 0) {
      return { events: 0, anomalies: 0, label: '' };
    }
    const startIdx = Math.max(0, activeIndex - trailFrames + 1);
    let events = 0;
    let anomalies = 0;
    for (let i = startIdx; i <= activeIndex && i < data.frames.length; i++) {
      events += data.frames[i].events;
      anomalies += data.frames[i].anomalies;
    }
    const currentFrame = data.frames[Math.min(activeIndex, data.frames.length - 1)];
    return {
      events,
      anomalies,
      label: formatFrameTimestamp(currentFrame.ts, data.bucketHours),
    };
  }, [data, activeIndex, trailFrames]);

  const sparklineBars = useMemo(() => {
    if (!data || data.frames.length === 0) return [];
    const targetBars = 96;
    const step = Math.max(1, data.frames.length / targetBars);
    const bars: Array<{ ratio: number; startFrame: number }> = [];
    const count = Math.min(targetBars, data.frames.length);

    let peak = 1;
    const sums: number[] = [];
    for (let i = 0; i < count; i++) {
      const from = Math.floor(i * step);
      const to = Math.max(from + 1, Math.floor((i + 1) * step));
      let sum = 0;
      for (let j = from; j < to && j < data.frames.length; j++) {
        sum += data.frames[j].anomalies;
      }
      const avg = sum / (to - from);
      if (avg > peak) peak = avg;
      sums.push(avg);
    }
    for (let i = 0; i < count; i++) {
      bars.push({
        ratio: Math.max(0.06, Math.sqrt(sums[i] / peak)),
        startFrame: Math.floor(i * step),
      });
    }
    return bars;
  }, [data]);

  const tickLabels = useMemo(() => {
    if (!data || data.frames.length < 2) return [];
    const ticks = 6;
    const labels: Array<{ idx: number; text: string }> = [];
    for (let i = 0; i <= ticks; i++) {
      const idx = Math.round((i / ticks) * (data.frames.length - 1));
      const ts = data.frames[idx]?.ts;
      if (!ts) continue;
      const dt = new Date(ts * 1000);
      const text =
        data.frameCount > 60
          ? `${monthFormatter.format(dt).replace('.', '')}/${String(dt.getUTCFullYear()).slice(2)}`
          : dateFormatter.format(dt).slice(0, 6);
      labels.push({ idx, text });
    }
    return labels;
  }, [data]);

  const handleTogglePlay = () => {
    if (!timelineActive) {
      setTimelineActive(true);
      timelineCursorStore.setFrame(0);
      setIsPlaying(true);
      return;
    }
    if (!isPlaying && data && clampedFrame >= data.frameCount - 1.05) {
      timelineCursorStore.setFrame(0);
    }
    setIsPlaying((prev) => !prev);
  };

  const handleSelectSpan = (days: (typeof TIMELINE_SPANS)[number]['days']) => {
    setDateRange(null);
    setSpanDays(days);
    setTimelineActive(true);
    setIsPlaying(false);
  };

  const handleReturnLive = () => {
    setIsPlaying(false);
    setRequested(false);
    setTimelineActive(false);
  };

  const handleCycleSpeed = () => {
    const idx = TIMELINE_SPEEDS.indexOf(speed);
    setSpeed(TIMELINE_SPEEDS[(idx + 1) % TIMELINE_SPEEDS.length]);
  };

  const handleCycleTrail = () => {
    const idx = TIMELINE_TRAILS.findIndex((item) => item.frames === trailFrames);
    setTrailFrames(TIMELINE_TRAILS[(idx + 1) % TIMELINE_TRAILS.length].frames);
  };

  const progressPct = maxFrame > 0 ? (clampedFrame / maxFrame) * 100 : 0;

  return (
    <div className="w-full max-w-2xl select-none">
      <div className="p-3.5 rounded-[1.75rem] bg-black/75 backdrop-blur-2xl border border-white/15 shadow-2xl flex flex-col gap-2.5 transition-all">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs px-1.5">
          <div className="flex items-center gap-2 text-white/80 min-w-0">
            <Calendar className="w-4 h-4 text-red-400 shrink-0" />
            <span className="font-bold tracking-tight">Linha do Tempo</span>
            {timelineActive ? (
              <span className="px-2 py-0.5 rounded-lg bg-red-500/20 border border-red-500/30 text-[11px] font-mono font-bold text-red-300">
                {windowStats.label || 'Carregando…'}
              </span>
            ) : (
              <span className="text-[10px] text-white/45 font-mono truncate">
                {dateRange ? formatDateRange(dateRange) : `Ao vivo · ${filters.hours}h`}
              </span>
            )}
            {timelineActive && isFetching && (
              <Loader2 className="w-3.5 h-3.5 text-amber-400 animate-spin shrink-0" />
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <div className="flex items-center bg-white/5 border border-white/10 rounded-xl p-0.5">
              {TIMELINE_SPANS.map((span) => {
                const selected = timelineActive && !dateRange && spanDays === span.days;
                return (
                  <button
                    key={span.days}
                    type="button"
                    onClick={() => handleSelectSpan(span.days)}
                    className={`px-2 py-0.5 rounded-lg text-[10px] font-bold transition-colors cursor-pointer ${
                      selected
                        ? 'bg-red-500/30 text-red-200 border border-red-400/40'
                        : 'text-white/55 hover:text-white'
                    }`}
                  >
                    {span.label}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={handleTogglePlay}
              className={`px-3 py-1 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                isPlaying && timelineActive
                  ? 'bg-red-500 text-white shadow-[0_0_15px_rgba(239,68,68,0.45)]'
                  : 'bg-white/10 hover:bg-white/20 text-white border border-white/10'
              }`}
            >
              {isPlaying && timelineActive ? (
                <>
                  <Pause className="w-3.5 h-3.5" />
                  <span>Pausar</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Time-Lapse</span>
                </>
              )}
            </button>

            {forecastsAvailable && <button type="button" aria-pressed={compare}
              title="Comparar previsões e detecções do mesmo dia em Brasília"
              onClick={() => { setRequested(!compare); setTimelineActive(true); }}
              className={`flex items-center gap-1 rounded-xl border px-2 py-1 text-[10px] font-bold cursor-pointer ${compare
                ? 'bg-purple-500/30 border-purple-400/70 text-purple-100' : 'bg-purple-500/5 border-purple-400/30 text-purple-300'}`}>
              <span className="h-2 w-2 rounded-full bg-purple-400" /> Previsões
            </button>}

            {timelineActive && (
              <>
                <button
                  type="button"
                  onClick={handleCycleSpeed}
                  title="Velocidade da animação"
                  className="px-2 py-1 rounded-xl bg-white/5 hover:bg-white/15 text-white/75 hover:text-white border border-white/10 text-[10px] font-mono font-bold transition-colors cursor-pointer"
                >
                  {speed}x
                </button>
                <button
                  type="button"
                  onClick={handleCycleTrail}
                  title="Persistência do rastro de fogo"
                  className="px-2 py-1 rounded-xl bg-white/5 hover:bg-white/15 text-amber-300/90 hover:text-amber-200 border border-white/10 text-[10px] font-bold flex items-center gap-1 transition-colors cursor-pointer"
                >
                  <Sparkles className="w-3 h-3" />
                  <span>{data && data.bucketHours < 24 ? `${trailFrames * data.bucketHours}h` : `${trailFrames}d`}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsPlaying(false);
                    timelineCursorStore.setFrame(0);
                  }}
                  title="Voltar ao início da janela"
                  className="p-1.5 rounded-xl bg-white/5 hover:bg-white/15 text-white/55 hover:text-white border border-white/5 transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={handleReturnLive}
                  title="Voltar ao mapa ao vivo interativo"
                  className="px-2.5 py-1 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 text-[10px] font-bold flex items-center gap-1 transition-colors cursor-pointer"
                >
                  <Radio className="w-3 h-3" />
                  <span>Ao vivo</span>
                </button>
              </>
            )}
          </div>
        </div>

        <div className="relative px-1.5 pt-1">
          {timelineActive && sparklineBars.length > 0 && (
            <div className="h-7 flex items-end gap-[1px] mb-1 px-0.5 pointer-events-none">
              {sparklineBars.map((bar, idx) => {
                const barPct = (idx / Math.max(1, sparklineBars.length - 1)) * 100;
                const isActiveWindow =
                  barPct <= progressPct + 1 &&
                  barPct >= progressPct - Math.max(2, (trailFrames / Math.max(1, maxFrame)) * 100);
                return (
                  <div
                    key={idx}
                    className={`flex-1 rounded-t-[2px] transition-colors duration-75 ${
                      isActiveWindow
                        ? 'bg-amber-400'
                        : barPct < progressPct
                          ? 'bg-red-500/55'
                          : 'bg-white/15'
                    }`}
                    style={{ height: `${Math.round(bar.ratio * 100)}%` }}
                  />
                );
              })}
            </div>
          )}

          <input
            type="range"
            aria-label="Posição na linha do tempo de focos de incêndio"
            min={0}
            max={maxFrame}
            step={0.1}
            value={timelineActive ? clampedFrame : maxFrame}
            onPointerDown={() => {
              if (!timelineActive) setTimelineActive(true);
              if (isPlaying) setIsPlaying(false);
            }}
            onChange={(e) => {
              if (!timelineActive) setTimelineActive(true);
              timelineCursorStore.setFrame(Number(e.target.value));
            }}
            className="w-full accent-red-500 h-2 bg-white/15 rounded-lg cursor-pointer appearance-none focus:outline-none"
          />
        </div>

        {timelineActive ? (
          <div className="flex flex-wrap items-center justify-between gap-y-1 text-[10px] font-mono text-white/50 px-1.5">
            <div className="flex items-center gap-3 flex-1 justify-between mr-4">
              {tickLabels.map((tick) => (
                <button
                  key={tick.idx}
                  type="button"
                  onClick={() => {
                    setIsPlaying(false);
                    timelineCursorStore.setFrame(tick.idx);
                  }}
                  className="hover:text-white transition-colors cursor-pointer"
                >
                  {tick.text}
                </button>
              ))}
            </div>
            <div className="text-right text-white/75 shrink-0 font-bold">
              {isError ? (
                <span className="text-red-400">Erro ao carregar</span>
              ) : data ? (
                <span>
                  {windowStats.events.toLocaleString('pt-BR')} ev · {windowStats.anomalies.toLocaleString('pt-BR')} focos
                  {compare && <span className="ml-2 text-purple-300">
                    {archive.isError ? 'Erro nas previsões' : !archive.data ? 'Carregando previsões…'
                      : forecast ? `${forecast.points.length.toLocaleString('pt-BR')} ${forecast.points.length === 1 ? 'alerta' : 'alertas'} no dia${forecast.reconstructed ? ' · histórico' : ''}`
                        : 'Sem previsão arquivada no dia'}
                  </span>}
                </span>
              ) : (
                <span>Carregando série…</span>
              )}
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between text-[10px] text-white/45 px-1.5">
            <span>Arraste a barra ou clique em 7d / 30d / 90d / 12m para navegar sem travar</span>
            <span className="font-mono text-white/35">60 FPS local</span>
          </div>
        )}
      </div>
    </div>
  );
}
