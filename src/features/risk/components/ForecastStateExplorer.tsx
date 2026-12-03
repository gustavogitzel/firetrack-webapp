import { ChevronLeft, ChevronRight } from 'lucide-react';
import { brazilStates } from '@/features/spatial/utils/brazil-states';
import type { StateCells, ExplorerCell } from '../utils/forecast-state-cells';
import { ForecastDisclosure } from './ForecastDisclosure';

export function ForecastStateExplorer({ uf, cells, selected, observed, onState, onCell, pending, onDetails }: {
  uf: string; cells: StateCells; selected?: number | null; observed: boolean; pending: boolean;
  onState: (uf: string) => void; onCell: (cell: ExplorerCell) => void;
  onDetails?: () => void;
}) {
  const options = [...(cells.get(uf)?.values() ?? [])].sort((a, b) => a.number - b.number);
  const index = options.findIndex(c => c.number === selected);
  const label = observed ? 'Células com detecção' : 'Células da previsão';
  const field = 'mt-1 min-w-0 w-full rounded-lg border border-white/20 bg-neutral-900 p-2 [color-scheme:dark]';
  const button = 'cursor-pointer self-end rounded-lg border border-violet-300/30 p-2 text-violet-200 disabled:opacity-35';
  return <ForecastDisclosure title="Explorar por estado">
    <label className="mt-1 block">Estado
      <select className={field} value={uf} onChange={e => onState(e.target.value)}>
        <option value="">Brasil inteiro</option>
        {Object.entries(brazilStates).map(([code, state]) => {
          const group = cells.get(code);
          const count = observed ? group?.size ?? 0 : [...(group?.values() ?? [])].filter(c => c.alert).length;
          const unit = observed ? (count === 1 ? 'célula' : 'células') : (count === 1 ? 'alerta' : 'alertas');
          return <option key={code} value={code}>{state.name} ({code}){!pending && cells.size > 0 && ' · ' + count + ' ' + unit}</option>;
        })}
      </select>
    </label>
    {uf && (pending ? <p role="status" className="mt-2 text-white/70">Consultando células…</p>
      : options.length ? <div className="mt-2 flex items-end gap-1">
        <button type="button" aria-label="Célula anterior" className={button} disabled={index < 1}
          onClick={() => onCell(options[index - 1])}><ChevronLeft aria-hidden size={15} /></button>
        <label className="min-w-0 flex-1">{label}
          <select className={field} value={options[index]?.number ?? ''}
            onChange={e => { const cell = cells.get(uf)?.get(Number(e.target.value)); if (e.target.value && cell) onCell(cell); else onState(uf); }}>
            <option value="">Selecione uma célula</option>
            {options.map(c => <option key={c.number} value={c.number}>{c.municipality ? c.municipality + ' · ' : ''}Célula {c.number}{c.alert ? ' · alerta previsto' : !observed ? ' · sem alerta' : ''}</option>)}
          </select>
        </label>
        <button type="button" aria-label="Próxima célula" className={button} disabled={index === options.length - 1}
          onClick={() => onCell(options[index + 1])}><ChevronRight aria-hidden size={15} /></button>
      </div> : <p className="mt-2 text-white/70">{observed ? 'Nenhuma célula com detecção nesta consulta.' : 'Sem células de previsão nesta emissão.'}</p>)}
    {index >= 0 && onDetails && <button type="button" onClick={onDetails}
      className="mt-2 cursor-pointer rounded py-1 font-semibold text-violet-200 underline underline-offset-2">
      Ver detalhes da célula
    </button>}
  </ForecastDisclosure>;
}
