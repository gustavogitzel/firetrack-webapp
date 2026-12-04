import { useMemo, useState } from 'react';
import { useAtom } from 'jotai';
import {
  Thermometer,
  Wind,
  Droplets,
  CloudRain,
  X,
  ShieldAlert,
  Compass,
  Loader2,
  MapPin,
  RotateCcw,
} from 'lucide-react';
import { activeViewAtom } from '@/state/navigation.atoms';
import { mapFlyToTargetAtom } from '@/state/selection.atoms';
import { BRAZIL_STATES, type BrazilState } from '@/state/filters.atoms';
import { useFireEventDetailQuery } from '@/features/telemetry/api/useFireEventDetailQuery';
import { useWeatherSnapshotQuery } from '@/features/telemetry/api/useWeatherSnapshotQuery';
import { useFireEventsQuery } from '@/features/telemetry/api/useFireEventsQuery';
import { useMunicipalitiesQuery } from '@/features/analytics/api/useMunicipalitiesQuery';
import { calculateFireRisk } from '@/features/telemetry/utils/fire-risk';
import { StatCard } from '../atoms/StatCard';
import { Badge } from '../atoms/Badge';

interface ManualCitySelection {
  ibgeCode: string;
  name: string;
  state: string;
  latitude: number;
  longitude: number;
}

const SELECT_CLASS =
  'w-full px-3 py-2 rounded-xl bg-white/[0.06] border border-white/10 text-xs font-semibold text-white focus:outline-none focus:border-red-500/50 [color-scheme:dark]';
const OPTION_CLASS = 'bg-neutral-900 text-white';

export function WeatherRiskPanel() {
  const [activeView, setActiveView] = useAtom(activeViewAtom);
  const [, setFlyTo] = useAtom(mapFlyToTargetAtom);

  const [selectedState, setSelectedState] = useState<BrazilState | ''>('');
  const [manualCity, setManualCity] = useState<ManualCitySelection | null>(null);
  const [selectedEventOverrideId, setSelectedEventOverrideId] = useState<string | null>(null);

  const isOpen = activeView === 'weather';

  const { data: detail } = useFireEventDetailQuery();
  const { data: fireEvents } = useFireEventsQuery();
  const { data: municipalities, isFetching: loadingMunicipalities } = useMunicipalitiesQuery(
    isOpen && selectedState ? selectedState : null,
  );

  const topFireEvents = useMemo(() => {
    if (!fireEvents?.length) return [];
    const seen = new Set<string>();
    return [...fireEvents]
      .sort((a, b) => (b.max_frp ?? 0) - (a.max_frp ?? 0))
      .filter((event) => {
        const key = `${event.municipality ?? event.id}|${event.state ?? ''}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, 15);
  }, [fireEvents]);

  const highestFrpEvent = topFireEvents[0];
  const overrideEvent = selectedEventOverrideId
    ? fireEvents?.find((event) => event.id === selectedEventOverrideId)
    : undefined;

  const activeTarget = useMemo(() => {
    if (manualCity) {
      const matchingFire = fireEvents?.find(
        (event) =>
          event.state?.toUpperCase() === manualCity.state.toUpperCase() &&
          event.municipality?.toLowerCase() === manualCity.name.toLowerCase(),
      );
      return {
        label: manualCity.name,
        state: manualCity.state,
        centroid: { latitude: manualCity.latitude, longitude: manualCity.longitude },
        maxFrp: matchingFire?.max_frp ?? 0,
        isCustom: true,
      };
    }

    if (overrideEvent) {
      return {
        label: overrideEvent.municipality ?? 'Foco Ativo',
        state: overrideEvent.state,
        centroid: overrideEvent.centroid,
        maxFrp: overrideEvent.max_frp ?? 0,
        isCustom: true,
      };
    }

    if (detail) {
      const detailMaxFrp = Math.max(0, ...(detail.anomalies?.map((a) => a.frp ?? 0) ?? [0]));
      return {
        label: detail.municipality ?? 'Foco Selecionado',
        state: detail.state,
        centroid: detail.centroid,
        maxFrp: detailMaxFrp,
        isCustom: false,
      };
    }

    if (highestFrpEvent) {
      return {
        label: highestFrpEvent.municipality ?? 'Foco Ativo',
        state: highestFrpEvent.state,
        centroid: highestFrpEvent.centroid,
        maxFrp: highestFrpEvent.max_frp ?? 0,
        isCustom: false,
      };
    }

    return null;
  }, [manualCity, overrideEvent, detail, highestFrpEvent, fireEvents]);

  const { data: weather, isLoading, isFetching, isError } = useWeatherSnapshotQuery(
    isOpen ? activeTarget?.centroid.latitude : undefined,
    isOpen ? activeTarget?.centroid.longitude : undefined,
  );

  if (!isOpen) return null;

  const risk = calculateFireRisk(
    weather?.temperature_c,
    weather?.relative_humidity_pct,
    weather?.wind_speed_kmh,
    activeTarget?.maxFrp ?? 0,
  );

  const handleSelectMunicipality = (ibgeCode: string) => {
    if (!ibgeCode) {
      setManualCity(null);
      return;
    }
    const found = municipalities?.find((m) => m.ibge_code === ibgeCode);
    if (!found || found.latitude == null || found.longitude == null) return;
    setSelectedEventOverrideId(null);
    setManualCity({
      ibgeCode: found.ibge_code,
      name: found.name,
      state: found.state,
      latitude: found.latitude,
      longitude: found.longitude,
    });
  };

  const handleSelectActiveEvent = (eventId: string) => {
    if (!eventId) {
      setSelectedEventOverrideId(null);
      return;
    }
    setManualCity(null);
    setSelectedState('');
    setSelectedEventOverrideId(eventId);
  };

  const handleResetAuto = () => {
    setManualCity(null);
    setSelectedState('');
    setSelectedEventOverrideId(null);
  };

  return (
    <div className="absolute top-0 right-0 z-20 h-full w-full max-w-md bg-neutral-950/85 backdrop-blur-3xl border-l border-white/10 shadow-2xl flex flex-col select-none">
      <div className="p-5 border-b border-white/10 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-xl bg-red-500/20 text-red-400 border border-red-500/30">
            <Thermometer className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-lg font-bold text-white tracking-tight">Clima & Risco de Fogo</h3>
            <p className="text-xs text-white/50">Índice de Meteorologia Florestal (FWI)</p>
          </div>
        </div>
        <button
          onClick={() => setActiveView('map')}
          className="p-2 rounded-xl text-white/40 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-5 space-y-5 scrollbar-thin scrollbar-track-transparent scrollbar-thumb-white/10">
        <div className="p-4 rounded-2xl bg-white/[0.04] border border-white/10 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <span className="text-[10px] font-bold uppercase tracking-widest text-white/40 flex items-center gap-1.5">
                <MapPin className="w-3 h-3 text-red-400" />
                <span>Ponto de Referência</span>
                {isFetching && !isLoading && (
                  <Loader2 className="w-3 h-3 text-amber-400 animate-spin" />
                )}
              </span>
              <span className="text-sm font-bold text-white block mt-0.5 truncate">
                {activeTarget?.label ?? 'Selecione uma cidade'}
                {activeTarget?.state && (
                  <span className="text-white/45 font-normal"> — {activeTarget.state}</span>
                )}
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {activeTarget?.isCustom && (
                <button
                  type="button"
                  onClick={handleResetAuto}
                  title="Voltar para o foco de maior intensidade"
                  className="p-1.5 rounded-xl bg-white/5 hover:bg-white/15 border border-white/10 text-white/60 hover:text-white transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              )}
              {activeTarget?.centroid && (
                <button
                  type="button"
                  onClick={() =>
                    setFlyTo({
                      latitude: activeTarget.centroid.latitude,
                      longitude: activeTarget.centroid.longitude,
                      zoom: 10,
                    })
                  }
                  className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 text-white text-xs font-bold transition-all cursor-pointer"
                >
                  Focar no Mapa
                </button>
              )}
            </div>
          </div>

          <div className="pt-2 border-t border-white/10 space-y-2.5">
            <div className="grid grid-cols-[5.5rem_1fr] gap-2">
              <label className="block space-y-1">
                <span className="block text-[9px] font-extrabold uppercase tracking-widest text-white/40">
                  UF
                </span>
                <select
                  value={selectedState}
                  onChange={(e) => {
                    const nextUf = e.target.value as BrazilState | '';
                    setSelectedState(nextUf);
                    setManualCity(null);
                  }}
                  className={SELECT_CLASS}
                >
                  <option value="" className={OPTION_CLASS}>
                    UF…
                  </option>
                  {BRAZIL_STATES.map((uf) => (
                    <option key={uf} value={uf} className={OPTION_CLASS}>
                      {uf}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1">
                <span className="block text-[9px] font-extrabold uppercase tracking-widest text-white/40">
                  Cidade (IBGE)
                </span>
                <select
                  value={manualCity?.ibgeCode ?? ''}
                  onChange={(e) => handleSelectMunicipality(e.target.value)}
                  disabled={!selectedState || loadingMunicipalities}
                  className={`${SELECT_CLASS} disabled:opacity-45`}
                >
                  <option value="" className={OPTION_CLASS}>
                    {!selectedState
                      ? 'Escolha a UF primeiro'
                      : loadingMunicipalities
                        ? 'Carregando municípios…'
                        : 'Selecione a cidade'}
                  </option>
                  {(municipalities ?? []).map((m) => (
                    <option key={m.ibge_code} value={m.ibge_code} className={OPTION_CLASS}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {topFireEvents.length > 0 && (
              <label className="block space-y-1">
                <span className="block text-[9px] font-extrabold uppercase tracking-widest text-white/40">
                  Ou escolha um foco ativo no período
                </span>
                <select
                  value={selectedEventOverrideId ?? ''}
                  onChange={(e) => handleSelectActiveEvent(e.target.value)}
                  className={SELECT_CLASS}
                >
                  <option value="" className={OPTION_CLASS}>
                    Automático ({highestFrpEvent?.municipality ?? 'Maior FRP'}
                    {highestFrpEvent?.state ? ` - ${highestFrpEvent.state}` : ''})
                  </option>
                  {topFireEvents.map((event) => (
                    <option key={event.id} value={event.id} className={OPTION_CLASS}>
                      {event.municipality ?? 'Foco sem município'}
                      {event.state ? ` — ${event.state}` : ''} ({event.anomaly_count} focos)
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        </div>

        {isLoading && (
          <div className="py-12 flex flex-col items-center justify-center gap-2 text-white/50 text-xs">
            <Loader2 className="w-6 h-6 text-red-400 animate-spin" />
            <span>Consultando estação meteorológica da API...</span>
          </div>
        )}

        {isError && (
          <div className="py-8 text-center text-xs text-red-400 bg-red-500/10 border border-red-500/20 rounded-2xl">
            Não foi possível obter a telemetria de clima para este ponto.
          </div>
        )}

        {risk && !isLoading && (
          <div
            className={`p-5 rounded-3xl border backdrop-blur-2xl flex flex-col gap-3 transition-all ${
              risk.color === 'red'
                ? 'bg-red-950/40 border-red-500/50 shadow-[0_0_30px_rgba(239,68,68,0.25)]'
                : risk.color === 'orange'
                  ? 'bg-orange-950/40 border-orange-500/50 shadow-[0_0_25px_rgba(249,115,22,0.2)]'
                  : 'bg-amber-950/40 border-amber-500/50'
            }`}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShieldAlert
                  className={`w-6 h-6 ${
                    risk.color === 'red' ? 'text-red-400 animate-pulse' : 'text-orange-400'
                  }`}
                />
                <span className="text-xs font-extrabold uppercase tracking-widest text-white/70">
                  Índice de Risco (FWI)
                </span>
              </div>
              <Badge variant={risk.color === 'red' ? 'critical' : 'nominal'} pulse>
                Risco {risk.level}
              </Badge>
            </div>

            <div className="flex items-baseline gap-2">
              <span className="text-4xl font-black text-white font-mono tracking-tight">
                {risk.fwiScore}
              </span>
              <span className="text-xs text-white/50 font-bold uppercase tracking-wider">
                pontos FWI
              </span>
            </div>

            <p className="text-xs text-white/80 leading-relaxed font-medium">
              {risk.description}
            </p>
          </div>
        )}

        {!isLoading && (
          <div className="space-y-3">
            <h4 className="text-xs font-extrabold uppercase tracking-widest text-white/50">
              Telemetria Meteorológica Real
            </h4>

            <div className="grid grid-cols-2 gap-3">
              <StatCard
                label="Temperatura"
                value={weather?.temperature_c != null ? weather.temperature_c.toFixed(1) : '—'}
                unit="°C"
                color="orange"
                icon={<Thermometer className="w-4 h-4" />}
              />

              <StatCard
                label="Umidade Relativa"
                value={weather?.relative_humidity_pct != null ? weather.relative_humidity_pct.toFixed(0) : '—'}
                unit="%"
                color="sky"
                icon={<Droplets className="w-4 h-4" />}
              />

              <StatCard
                label="Velocidade do Vento"
                value={weather?.wind_speed_kmh != null ? weather.wind_speed_kmh.toFixed(1) : '—'}
                unit="km/h"
                color="amber"
                icon={<Wind className="w-4 h-4" />}
              />

              <StatCard
                label="Precipitação"
                value={weather?.precipitation_mm != null ? weather.precipitation_mm.toFixed(1) : '—'}
                unit="mm"
                color="neutral"
                icon={<CloudRain className="w-4 h-4" />}
              />
            </div>
          </div>
        )}

        {!isLoading && weather?.wind_speed_kmh != null && (
          <div className="p-4 rounded-2xl bg-white/[0.04] border border-white/10 space-y-3">
            <div className="flex items-center justify-between text-white/60 text-xs font-bold">
              <div className="flex items-center gap-2">
                <Compass className="w-4 h-4 text-sky-400" />
                <span>Direção e Propagação pelo Vento</span>
              </div>
              {weather.wind_direction_10m != null && (
                <span className="text-[10px] font-mono text-white/40">
                  {weather.wind_direction_10m}°
                </span>
              )}
            </div>

            <p className="text-xs text-white/60 leading-relaxed">
              Ventos medidos a {weather.wind_speed_kmh.toFixed(1)} km/h na estação de telemetria.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
