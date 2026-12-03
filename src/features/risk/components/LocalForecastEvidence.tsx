import { useState } from 'react';
import {
  ArrowDownRight, ArrowUpRight, CalendarDays, CloudRain, CloudSun, Droplets,
  Flame, MapPin, Minus, Radio, Satellite, Thermometer, Wind, Zap,
} from 'lucide-react';
import { ProgressBar } from '@/shared/components/atoms/ProgressBar';
import { StatCard } from '@/shared/components/atoms/StatCard';
import type { StateForecast } from '../api/useLocalNationalForecast';
import { formatForecastTime } from '../utils/forecast-format';

type Evidence = NonNullable<StateForecast['properties']['evidence']>;
type Signal = keyof Evidence['contributions'];

const signals = {
  thermal: { label: 'Histórico de calor', subject: 'O histórico de calor', source: 'INPE', icon: Flame },
  goes: { label: 'Imagens de satélite', subject: 'As imagens de satélite', source: 'GOES', icon: Satellite },
  weather: { label: 'Condições do tempo', subject: 'As condições do tempo', source: 'GFS', icon: CloudSun },
  location: { label: 'Localização da célula', subject: 'A localização da célula', source: 'Grade', icon: MapPin },
  calendar: { label: 'Estação e horário', subject: 'A época do ano e o horário', source: 'Calendário', icon: CalendarDays },
} satisfies Record<Signal, { label: string; subject: string; source: string; icon: typeof Flame }>;

const quantity = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
const heading = 'text-lg font-bold tracking-tight text-white';

function signalContext(signal: Signal, e: Evidence, cell: StateForecast['properties'], issue: string) {
  switch (signal) {
    case 'thermal':
      if (!e.thermal_count) return 'Na janela anterior, o INPE não registrou detecções nesta célula.';
      return <>Na janela anterior, o INPE registrou <strong>{quantity.format(e.thermal_count)} {e.thermal_count === 1 ? 'detecção' : 'detecções'}</strong> de <strong>{e.satellites} {e.satellites === 1 ? 'satélite' : 'satélites'}</strong> nesta célula.</>;
    case 'goes':
      if (e.goes_fire_pixels === null) return 'A célula ficou sem cobertura do GOES na última cena.';
      if (e.goes_fire_pixels === 0) return 'Na última cena, o GOES não identificou pixels de fogo nesta célula.';
      return <>Na última cena, o GOES identificou <strong>{e.goes_fire_pixels} {e.goes_fire_pixels === 1 ? 'pixel' : 'pixels'} de fogo</strong> nesta célula.</>;
    case 'weather':
      return <>Para as 24 horas da previsão, o GFS indicou umidade mínima de <strong>{quantity.format(e.humidity_min_pct)}%</strong> e vento de até <strong>{quantity.format(e.wind_max_kmh)} km/h</strong>.</>;
    case 'location':
      return `O modelo considera a posição desta célula de 10 km em ${[cell.municipality, cell.uf].filter(Boolean).join(' · ')} e as células vizinhas.`;
    case 'calendar':
      return 'O modelo considera a sazonalidade e o horário dos sete mapas. A referência desta emissão é ' + formatForecastTime(issue) + '.';
  }
}

function direction(value: number) {
  if (value > 0) return { label: 'A favor', icon: ArrowUpRight, color: 'text-violet-200' };
  if (value < 0) return { label: 'Contra', icon: ArrowDownRight, color: 'text-sky-200' };
  return { label: 'Neutro', icon: Minus, color: 'text-white/65' };
}

export function ForecastSignals({ evidence, cell, issue }: { evidence: Evidence; cell: StateForecast['properties']; issue: string }) {
  const weighted = (Object.keys(signals) as Signal[]).map(key => ({ key, ...signals[key], value: evidence.contributions[key] }))
    .sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
  const [lead, ...others] = weighted;
  const maximum = Math.abs(lead.value);
  const tied = maximum === Math.abs(others[0].value);
  const LeadIcon = lead.icon;
  const trend = direction(lead.value);
  const plural = lead.key === 'weather' || lead.key === 'goes' || lead.key === 'calendar';
  const verb = lead.value > 0 ? (plural ? 'favoreceram' : 'favoreceu') : (plural ? 'pesaram contra' : 'pesou contra');
  return (
    <section aria-label="O que pesou na previsão" className="space-y-3">
      <h3 className={heading}>O que pesou na previsão</h3>
      {maximum > 0 ? <>
        <div className={'rounded-2xl border p-4 ' + (lead.value > 0
          ? 'border-violet-400/35 bg-gradient-to-br from-violet-500/20 to-violet-950/25'
          : 'border-sky-400/30 bg-gradient-to-br from-sky-500/15 to-slate-950')}>
          <div className="flex items-center gap-2.5">
            <span className={'rounded-xl border border-current/20 bg-white/5 p-2 ' + trend.color}><LeadIcon aria-hidden className="size-5" /></span>
            <span className={'text-sm font-semibold ' + trend.color}>{tied ? 'Entre os sinais mais fortes' : 'Maior influência'} · {lead.source}</span>
          </div>
          <h4 className="mt-3 text-xl font-bold leading-tight text-white">{lead.subject} {verb} um alerta</h4>
          <p className="mt-2 text-sm leading-relaxed text-white/85">{signalContext(lead.key, evidence, cell, issue)}</p>
        </div>
        <div className="space-y-3.5 rounded-2xl border border-white/10 bg-white/[0.035] p-4">
          <h4 className="font-semibold">Outros sinais</h4>
          <p className="text-sm leading-snug text-white/70">O comprimento das barras compara cada influência à principal, considerando sete dias na célula e nas vizinhas.</p>
          <ul className="space-y-3.5">{others.map(({ key, label, icon: Icon, value }) => {
            const { label: effect, icon: Arrow, color } = direction(value);
            return <li key={key}>
              <div className="mb-1.5 flex items-center justify-between gap-2 text-sm">
                <span className="flex items-center gap-2 font-medium"><Icon aria-hidden className="size-4 shrink-0 text-white/65" />{label}</span>
                <span className={'flex shrink-0 items-center gap-1 font-semibold ' + color}><Arrow aria-hidden className="size-4" />{effect}</span>
              </div>
              <div aria-hidden><ProgressBar color={value < 0 ? 'sky' : 'violet'} progress={100 * Math.abs(value) / maximum} /></div>
            </li>;
          })}</ul>
        </div>
      </> : <p className="rounded-2xl border border-white/10 p-4 text-sm">Os cinco grupos tiveram contribuição zero nesta previsão.</p>}
    </section>
  );
}

export function ForecastReadings({ evidence: e }: { evidence: Evidence }) {
  const [source, setSource] = useState<'satellite' | 'weather'>('satellite');
  const satellites = source === 'satellite';
  const button = 'inline-flex min-h-10 items-center justify-center gap-2 rounded-xl px-2 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-violet-300 ';
  const active = 'bg-violet-400/20 text-violet-100';
  const inactive = 'cursor-pointer text-white/65 hover:bg-white/5 hover:text-white';
  return <section aria-label="Dados da célula" className="space-y-3">
    <h3 className={heading}>Dados da célula</h3>
    <div role="group" aria-label="Fonte dos dados" className="grid grid-cols-2 gap-1 rounded-2xl border border-white/10 bg-white/[0.035] p-1">
      <button type="button" aria-pressed={satellites} onClick={() => setSource('satellite')} className={button + (satellites ? active : inactive)}><Satellite aria-hidden className="size-4" />Satélites</button>
      <button type="button" aria-pressed={!satellites} onClick={() => setSource('weather')} className={button + (!satellites ? active : inactive)}><CloudSun aria-hidden className="size-4" />Meteorologia</button>
    </div>
    <p className="text-sm leading-relaxed text-white/75">{satellites
      ? 'O INPE reúne detecções entre 36 e 12 horas antes da referência. O GOES mostra a cena do último mapa diário.'
      : 'Previsão do GFS para as 24 horas desta emissão.'}</p>
    <div className="grid grid-cols-2 gap-2.5">{satellites ? <>
      <StatCard size="regular" label="Detecções anteriores" value={quantity.format(e.thermal_count)} subtitle="INPE" icon={<Flame className="size-4" />} color="orange" />
      <StatCard size="regular" label="Satélites distintos" value={e.satellites} subtitle="INPE" icon={<Satellite className="size-4" />} color="sky" />
      <StatCard size="regular" label="Potência máxima" value={e.frp_max_mw === null ? '—' : quantity.format(e.frp_max_mw)} unit={e.frp_max_mw === null ? undefined : 'MW'} subtitle={e.frp_max_mw === null ? 'INPE · sem leitura' : 'INPE'} icon={<Zap className="size-4" />} color="amber" />
      <StatCard size="regular" label="Pixels de fogo" value={e.goes_fire_pixels ?? '—'} subtitle={e.goes_fire_pixels === null ? 'GOES · sem cobertura' : 'GOES'} icon={<Radio className="size-4" />} color="orange" />
    </> : <>
      <StatCard size="regular" label="Temperatura média" value={quantity.format(e.temperature_mean_c)} unit="°C" icon={<Thermometer className="size-4" />} color="orange" />
      <StatCard size="regular" label="Umidade mínima" value={quantity.format(e.humidity_min_pct)} unit="%" icon={<Droplets className="size-4" />} color="sky" />
      <StatCard size="regular" label="Vento máximo" value={quantity.format(e.wind_max_kmh)} unit="km/h" icon={<Wind className="size-4" />} color="neutral" />
      <StatCard size="regular" label="Chuva acumulada" value={quantity.format(e.rain_mm)} unit="mm" icon={<CloudRain className="size-4" />} color="sky" />
    </>}</div>
  </section>;
}
