import { useId, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { ChevronDown, History, SlidersHorizontal } from 'lucide-react';
import type { RiskForecastCollection } from '../api/risk-reader';
import type { RiskHorizon, RiskRun } from '../schemas/risk.schema';
import { forecastClasses } from '../utils/forecast-classes';
import { forecastHistoryStatus, forecastHorizonLabel, formatForecastTime } from '../utils/forecast-format';

interface ForecastControlsProps {
  horizon: RiskHorizon;
  onHorizonChange: (horizon: RiskHorizon) => void;
  historicalRunId: string | null;
  suggestedRunId: string | null;
  onRunChange: (runId: string | null) => void;
  metadata?: RiskForecastCollection['metadata'];
  run?: RiskRun;
  cells: RiskForecastCollection['features'];
  selectedCellId?: string;
  onCellChange: (cellId: string) => void;
  message?: string;
  retry?: () => void;
  headChanged: boolean;
  nextExpectedUpdate?: string;
  triggerRef?: Ref<HTMLButtonElement>;
}

const horizons = [24, 48, 168] as const;
const focusRing = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-300';
const actionStyle = `min-h-10 cursor-pointer rounded-xl border border-violet-300/30 bg-violet-400/10 px-3 font-semibold text-violet-100 hover:bg-violet-400/20 disabled:cursor-default disabled:opacity-40 ${focusRing}`;
const fieldStyle = `min-h-10 min-w-0 rounded-xl border border-white/20 bg-neutral-900 px-2.5 text-white [color-scheme:dark] ${focusRing}`;

function ForecastHistory({ historicalRunId, suggestedRunId, onRunChange }: Pick<ForecastControlsProps,
  'historicalRunId' | 'suggestedRunId' | 'onRunChange'>) {
  const inputId = useId();
  const [draft, setDraft] = useState<string>();
  const details = useRef<HTMLDetailsElement>(null);
  const summary = useRef<HTMLElement>(null);
  function chooseRun(runId: string | null) {
    onRunChange(runId);
    setDraft(undefined);
    if (details.current) details.current.open = false;
    summary.current?.focus();
  }
  return (
    <div className="space-y-2">
      {historicalRunId && (
        <button type="button" onClick={() => chooseRun(null)} className={actionStyle}>
          Voltar à previsão atual
        </button>
      )}
      <details ref={details}>
        <summary ref={summary} className={`w-fit cursor-pointer rounded-md py-2 font-semibold text-violet-200 ${focusRing}`}>
          Consultar histórico
        </summary>
        <form className="mt-1 space-y-2" onSubmit={event => {
          event.preventDefault();
          const id = new FormData(event.currentTarget).get('runId');
          if (typeof id === 'string') chooseRun(id);
        }}>
          <label htmlFor={inputId} className="block text-white/80">Identificador da emissão</label>
          <input id={inputId} name="runId" type="text" required pattern="[0-9a-f]{64}"
            title="Use os 64 caracteres hexadecimais da emissão, em minúsculas."
            autoCapitalize="none" spellCheck={false} autoComplete="off"
            value={draft ?? historicalRunId ?? suggestedRunId ?? ''}
            onChange={event => setDraft(event.target.value.trim().toLowerCase())}
            className={`w-full font-mono text-xs ${fieldStyle}`} />
          <button type="submit" className={actionStyle}>Abrir histórico</button>
        </form>
      </details>
    </div>
  );
}

function ForecastCellSelector({ cells, selectedCellId, onCellChange }: Pick<ForecastControlsProps,
  'cells' | 'selectedCellId' | 'onCellChange'>) {
  const id = useId();
  const [choice, setChoice] = useState(selectedCellId ?? '');
  const value = cells.some(cell => cell.id === choice) ? choice : '';
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block font-semibold">Células visíveis</label>
      <div className="flex items-center gap-2">
        <select id={id} value={value} disabled={!cells.length}
          onChange={event => setChoice(event.target.value)} className={`flex-1 truncate ${fieldStyle}`}>
          <option value="">Selecione uma célula</option>
          {cells.map(({ id: cellId, properties }) => {
            const prefix = `${properties.grid_version}:`;
            const label = cellId.startsWith(prefix) ? cellId.slice(prefix.length) : cellId;
            return <option key={cellId} value={cellId}>Célula {label} · {forecastClasses[properties.class_label].label}</option>;
          })}
        </select>
        <button type="button" disabled={!value} onClick={() => onCellChange(value)} className={actionStyle}>
          Ver célula
        </button>
      </div>
    </div>
  );
}

function ForecastTimes({ metadata }: { metadata: RiskForecastCollection['metadata'] }) {
  const freshness = metadata.freshness;
  const minutes = Math.floor(freshness.age_seconds / 60);
  const age = `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[11px] leading-relaxed">
      <dt className="text-white/65">Emissão</dt>
      <dd><time dateTime={metadata.risk_issued_at}>{formatForecastTime(metadata.risk_issued_at)}</time></dd>
      <dt className="text-white/65">Início da previsão</dt>
      <dd><time dateTime={metadata.valid_from}>{formatForecastTime(metadata.valid_from)}</time></dd>
      <dt className="text-white/65">Fim da previsão</dt>
      <dd><time dateTime={metadata.valid_to}>{formatForecastTime(metadata.valid_to)}</time></dd>
      {freshness.state === 'stale' && <>
        <dt className="text-amber-200">Idade da emissão</dt>
        <dd className="text-amber-200">{age}</dd>
      </>}
      <dt className="text-white/65">Atualização esperada</dt>
      <dd><time dateTime={freshness.next_expected_update}>{formatForecastTime(freshness.next_expected_update)}</time></dd>
    </dl>
  );
}

export function ForecastControls({ horizon, onHorizonChange, historicalRunId, suggestedRunId, onRunChange,
  metadata, run, cells, selectedCellId, onCellChange, message, retry, headChanged, nextExpectedUpdate, triggerRef }: ForecastControlsProps) {
  const [expanded, setExpanded] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  useImperativeHandle(triggerRef, () => trigger.current!, []);
  const id = useId();
  const historical = historicalRunId !== null;
  const horizonText = horizon === 168 ? '7 dias' : `${horizon} horas`;
  const notice = headChanged ? 'Nova emissão carregada.' : undefined;
  const publication = metadata ?? run;
  const historicalStatus = historical && publication ? forecastHistoryStatus(publication) : '';

  return (
    <div className="relative max-w-full text-xs text-white"
      onKeyDown={event => {
        if (event.key === 'Escape' && expanded) {
          event.stopPropagation();
          setExpanded(false);
          trigger.current?.focus();
        }
      }}>
      <div className="max-w-64 rounded-2xl border border-violet-300/30 bg-neutral-950/95 shadow-xl">
        <button type="button" aria-label="Controles de Risco Futuro" aria-expanded={expanded} aria-controls={id}
          aria-describedby={`${id}-status`} ref={trigger}
          onClick={() => setExpanded(!expanded)}
          className={`flex min-h-10 w-full cursor-pointer items-center gap-2 rounded-2xl px-3 py-2 text-left font-bold hover:bg-white/5 ${focusRing}`}>
          <SlidersHorizontal aria-hidden="true" className="size-4 shrink-0 text-violet-300" />
          <span>Risco Futuro · {forecastHorizonLabel(horizon)}{historical && ' · Histórico'}</span>
          <ChevronDown aria-hidden="true" className={`ml-auto size-4 shrink-0 text-violet-200 ${expanded ? 'rotate-180' : ''}`} />
        </button>
        <div id={`${id}-status`} role="status" aria-live="polite" className="space-y-1 px-3 text-[11px] leading-relaxed">
          <span className="sr-only">{historical ? 'Modo histórico' : 'Modo atual'} · {horizonText}</span>
          {import.meta.env.MODE === 'risk-rehearsal' && <p className="pb-2 text-violet-200">Ensaio com dados sintéticos</p>}
          {notice && <p className="pb-2 text-violet-200">{notice}</p>}
          {message && <p className="pb-2 text-white/85">{message}</p>}
        </div>
        {retry && <button type="button" onClick={retry}
          className={`mx-3 mb-2 rounded text-violet-200 underline ${focusRing}`}>Tentar novamente</button>}
      </div>
      {expanded && (
        <section id={id} data-forecast-controls aria-label="Controles da previsão"
          className="absolute top-full left-0 z-10 mt-2 max-h-[min(65dvh,35rem)] w-[min(21rem,calc(100vw-6rem))] space-y-3 overflow-auto overscroll-contain rounded-2xl border border-violet-300/25 bg-neutral-950/95 p-3.5 shadow-2xl backdrop-blur-xl scrollbar-thin">
          <div>
            <label htmlFor={`${id}-horizon`} className="font-bold">Horizonte da previsão</label>
            <input id={`${id}-horizon`} type="range" min={0} max={2} step={1}
              value={horizons.indexOf(horizon)} aria-valuetext={horizonText}
              onChange={event => onHorizonChange(horizons[Number(event.target.value)])}
              className={`my-1 block h-8 w-full cursor-pointer touch-pan-y accent-violet-400 ${focusRing}`} />
            <div aria-hidden="true" className="flex justify-between font-mono text-[11px] text-white/70">
              {horizons.map(hours => <span key={hours} className={hours === horizon ? 'font-bold text-violet-200' : undefined}>
                {forecastHorizonLabel(hours)}
              </span>)}
            </div>
          </div>
          {historical && <p className="flex items-center gap-2 font-semibold text-amber-200">
            <History aria-hidden="true" className="size-4 shrink-0" />
            Emissão histórica{historicalStatus && ` · ${historicalStatus}`}
          </p>}
          {metadata && <ForecastTimes metadata={metadata} />}
          {!metadata && nextExpectedUpdate && <p className="text-[11px] text-white/75">Atualização esperada em{' '}
            <time dateTime={nextExpectedUpdate}>{formatForecastTime(nextExpectedUpdate)}</time>
          </p>}
          <div role="group" aria-label="Legenda de risco" className="space-y-2 border-t border-white/10 pt-3">
            <p className="font-semibold">Risco por célula</p>
            <ul className="grid grid-cols-2 gap-1.5">
              {Object.values(forecastClasses).map(({ label, color }) => (
                <li key={label} className="flex items-center gap-2">
                  <span aria-hidden="true" className="size-2.5 rounded-sm" style={{ backgroundColor: color }} />{label}
                </li>
              ))}
            </ul>
            <p className="text-[11px] leading-relaxed text-white/75">Cada ponto representa uma célula da grade. O nível indica o risco relativo de incêndio na área. A ocorrência de incêndio é incerta.</p>
          </div>
          <ForecastCellSelector key={`${metadata?.run_id}-${horizon}`} cells={cells} selectedCellId={selectedCellId}
            onCellChange={cellId => { setExpanded(false); onCellChange(cellId); }} />
          {metadata && (
            <details className="border-t border-white/10 pt-1">
              <summary className={`w-fit cursor-pointer rounded py-2 font-semibold text-white/80 ${focusRing}`}>Fonte e limitações</summary>
              <p className="mb-1 text-[11px] leading-relaxed text-white/80">Meteorologia ·{' '}
                <a href={metadata.attribution.url} target="_blank" rel="noreferrer" className="underline">{metadata.attribution.name}</a>
                {' · '}<a href={metadata.attribution.license_url} target="_blank" rel="noreferrer" className="underline">{metadata.attribution.license}</a>
              </p>
              <ul className="list-inside list-disc space-y-1 text-[11px] text-white/75">
                {metadata.limitations.map(limitation => <li key={limitation}>{limitation}</li>)}
              </ul>
            </details>
          )}
          <ForecastHistory historicalRunId={historicalRunId}
            suggestedRunId={suggestedRunId} onRunChange={onRunChange} />
        </section>
      )}
    </div>
  );
}
