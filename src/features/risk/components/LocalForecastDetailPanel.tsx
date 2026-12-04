import * as Dialog from '@radix-ui/react-dialog';
import { Clock, Crosshair, MapPin, Satellite, X } from 'lucide-react';
import { useRef, useState, type RefObject } from 'react';
import type { NationalForecast, StateForecast } from '../api/useLocalNationalForecast';
import { formatNationalTime, historyTime } from '../utils/local-forecast-format';
import type { HistoryComparison, HistoryDetection } from '../api/useNationalHistory';
import { HOTSPOT_SOURCE_LABELS } from '@/features/telemetry/utils/hotspot-labels';
import { StatCard } from '@/shared/components/atoms/StatCard';
import type { CellDetections } from '../utils/cell-detections';
import { ForecastCriticality } from './ForecastCriticality';
import { ForecastReadings, ForecastSignals } from './LocalForecastEvidence';

const card = 'rounded-2xl border border-white/10 bg-white/[0.035] p-4';

type PanelTarget =
  | { observation?: undefined; selected: StateForecast; metadata: NationalForecast['metadata'] }
  | { observation: HistoryDetection; selected?: StateForecast; metadata?: NationalForecast['metadata'] };

export function LocalForecastDetailPanel({ selected, metadata, observation, onClose, onOpenLinkedEvent, returnFocus, comparison, detections, detectionsLabel, mapActivityLabel }: PanelTarget & {
  onClose: () => void;
  onOpenLinkedEvent?: () => void;
  comparison?: HistoryComparison; detections?: CellDetections; detectionsLabel: string;
  mapActivityLabel?: string;
  returnFocus: RefObject<HTMLButtonElement | null>;
}) {
  const p = selected?.properties;
  const [open, setOpen] = useState(true);
  const closing = useRef(false);
  const cell = observation?.cell_no ?? p?.cell_no;
  const place = [observation?.municipality ?? p?.municipality, observation?.uf ?? p?.uf ?? observation?.state,
    cell != null ? 'célula ' + cell : null].filter(Boolean).join(' · ');
  const sectionTitle = observation ? 'Detecção observada' : p?.selected ? 'Evento de incêndio previsto' : 'Análise da célula';
  const windowStart = comparison && !observation && !comparison.reconstructed && metadata && Date.parse(metadata.generated_at) > Date.parse(comparison.start)
    ? metadata.generated_at : comparison?.start;
  const alert = observation ? observation.alert : p?.selected;
  return <Dialog.Root open={open} onOpenChange={next => { closing.current = !next; setOpen(next); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="forecast-drawer-backdrop fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px]" />
      <Dialog.Content onCloseAutoFocus={event => {
        if (!closing.current) return;
        if (returnFocus.current) { event.preventDefault(); returnFocus.current.focus({ preventScroll: true }); }
        onClose();
      }}
        className="forecast-drawer fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col border-l border-violet-300/25 bg-neutral-950 text-white shadow-2xl">
        <header className="flex shrink-0 items-start gap-3 border-b border-violet-300/20 bg-violet-500/[0.08] px-5 py-5">
          <span className="rounded-2xl border border-violet-400/30 bg-violet-500/15 p-2.5 text-violet-300"><Crosshair className="size-5" /></span>
          <div className="flex-1">
            <Dialog.Title className="text-lg font-bold">{sectionTitle}</Dialog.Title>
            <Dialog.Description className="mt-1 text-sm text-violet-200">{observation
              ? observation.sources.map(id => HOTSPOT_SOURCE_LABELS[id] ?? id).join(' e ') + ' · ' + observation.satellite
              : metadata?.training_outcome_end ? 'Previsão estadual fora do treino · 24 h' : metadata?.reconstructed ? 'Reconstituição histórica FireTrack · 24 h' : 'Previsão experimental FireTrack · 24 h'}</Dialog.Description>
          </div>
          <Dialog.Close aria-label={observation ? 'Fechar detalhes da detecção' : 'Fechar detalhes da previsão'} className="cursor-pointer rounded-lg p-2 text-white/65 hover:bg-white/10"><X className="size-5" /></Dialog.Close>
        </header>
        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6 sm:py-5 scrollbar-thin">
          <section className={card}>
            <h3 className="flex items-center gap-1.5 font-semibold"><MapPin className="size-4 shrink-0 text-violet-300" />
              {place || 'Local da detecção'}</h3>
            {cell != null && <p className="mt-1 text-sm text-white/70">Grade de 10 km{(observation?.biome || p?.biome) && ' · ' + (observation?.biome || p?.biome)}</p>}
            {observation && <p className="mt-2 text-sm">Observada em <time dateTime={observation.detected_at}>{formatNationalTime(observation.detected_at)}</time></p>}
            {p && <ForecastCriticality evidence={p.evidence} expanded />}
            <p className="mt-2 text-sm font-semibold text-violet-200">{alert == null ? (cell == null ? 'Fora da grade de células' : 'Sem previsão arquivada') : alert ? 'Alerta do modelo' : 'Sem alerta previsto'}</p>
            {observation && metadata && !metadata.reconstructed && !observation.prospective && <p className="mt-1 text-sm text-white/70">Detecção anterior ao cálculo da previsão.</p>}
          </section>
          {cell != null && <section aria-label="Detecções nesta célula" className="space-y-3">
            <h3 className="flex items-center gap-2 text-lg font-bold"><Satellite aria-hidden className="size-5 text-violet-300" />Detecções nesta célula</h3>
            {mapActivityLabel && <p className="flex items-center gap-2 text-sm"><MapPin aria-hidden className="size-4 shrink-0 text-red-300" />{mapActivityLabel}</p>}
            {comparison && detections && windowStart ? <>
              <p className="text-sm text-white/70">{observation ? 'Janela de observação' : metadata?.training_outcome_end ? 'Janela da previsão histórica' : comparison.reconstructed ? 'Janela reconstituída' : 'Observação após o cálculo'} · {historyTime(windowStart)} a {historyTime(comparison.end)} (Brasília){comparison.ongoing && ' · parcial'}</p>
              <div className="grid grid-cols-2 gap-2.5">{detections.providers.map(provider =>
                <StatCard key={provider.id} size="regular" label={HOTSPOT_SOURCE_LABELS[provider.id]}
                  value={provider.count ?? '—'} unit={provider.count === null ? undefined : provider.count === 1 ? 'detecção' : 'detecções'}
                  subtitle={provider.note} />)}</div>
            </> : <p role="status" className="text-sm text-white/70">{detectionsLabel}</p>}
          </section>}
          {onOpenLinkedEvent && <button type="button" onClick={onOpenLinkedEvent}
            className="min-h-10 cursor-pointer rounded-xl border border-red-400/25 bg-red-500/10 px-4 font-semibold text-red-300 hover:bg-red-500/20">
            Ver evento de incêndio
          </button>}
          {p && metadata && (p.evidence ? <>
            <ForecastSignals evidence={p.evidence} cell={p} issue={metadata.issued_at} />
            <ForecastReadings evidence={p.evidence} />
          </> : <p className={card + ' text-sm text-white/75'}>As contribuições e as leituras desta célula estão indisponíveis para esta emissão.</p>)}
          {metadata && <section className={card}>
            <h3 className="flex items-center gap-2 text-lg font-bold"><Clock aria-hidden className="size-5 text-violet-300" />Emissão e validade</h3>
            <ol className="ml-2 mt-4 space-y-3 border-l border-violet-300/25">
              {([['Referência', metadata.issued_at], ['Calculada em', metadata.generated_at], ['Válida até', metadata.valid_to]] as const).map(([label, instant]) =>
                <li key={label} className="relative pl-4 text-sm">
                  <span aria-hidden className="absolute -left-1 top-1.5 size-2 rounded-full bg-violet-300" />
                  <span className="text-white/70">{label}</span>{' '}<time dateTime={instant} className="font-medium">{formatNationalTime(instant)}</time>
                </li>)}
            </ol>
            <p className="mt-4 border-t border-white/10 pt-3 text-sm text-white/75">LightGBM nacional · <code>{metadata.model_version.slice(0, 12)}</code></p>
            <p className="mt-1 text-sm leading-relaxed text-white/70">A confirmação do alerta depende de uma detecção do NOAA-20 nesta célula durante a janela prevista.</p>
          </section>}
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
