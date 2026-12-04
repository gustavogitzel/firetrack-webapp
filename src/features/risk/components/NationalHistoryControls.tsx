import { useEffect, type ReactNode } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react';
import { brasiliaToday, shiftDay, type HistoryComparison, type HistoryLayer, type HistorySource, type NationalHistory } from '../api/useNationalHistory';
import { historyTime } from '../utils/local-forecast-format';

import { ForecastMenu } from './ForecastMenu';
import { ForecastDisclosure } from './ForecastDisclosure';

const field = 'w-full rounded-lg border border-white/20 bg-neutral-900 px-2 py-1.5 text-xs text-white [color-scheme:dark]';
const button = 'cursor-pointer rounded-lg border border-violet-300/30 px-2 py-1.5 text-violet-200 hover:bg-violet-800/30 disabled:opacity-40';
export function NationalHistoryControls({ history: h, result, failed, explorer }: {
  history: NationalHistory; result?: HistoryComparison; failed: boolean; explorer: ReactNode;
}) {
  const { day, playing, setPlaying, navigate } = h;
  const lastDay = shiftDay(brasiliaToday(), 1);
  useEffect(() => {
    if (!playing || !day || !result) return;
    if (day >= lastDay) { setPlaying(false); return; }
    const timer = window.setTimeout(() => { navigate(shiftDay(day, 1)); setPlaying(true); }, 2000);
    return () => window.clearTimeout(timer);
  }, [playing, day, result, lastDay, setPlaying, navigate]);
  if (!day) return null;
  const selected = h.issues.data?.issues.find(issue => issue.run_id === h.picked);
  return <ForecastMenu label="Histórico de previsões" title="Histórico" icon={<CalendarDays size={16} aria-hidden className="text-violet-300" />}
    action={<button className={button} onClick={() => navigate(null)}>Voltar ao vivo</button>}>
      <div className="flex items-center gap-1">
        <button aria-label="Dia anterior" className={button} onClick={() => navigate(shiftDay(day, -1))}><ChevronLeft size={15} /></button>
        <input className={field} type="date" aria-label="Dia em Brasília" value={day} max={lastDay}
          onChange={e => { if (e.target.value && e.target.value <= lastDay) navigate(e.target.value); }} />
        <button aria-label="Próximo dia" className={button} disabled={day >= lastDay} onClick={() => navigate(shiftDay(day, 1))}><ChevronRight size={15} /></button>
        <button className={button} aria-label={playing ? 'Pausar histórico' : 'Reproduzir histórico'} disabled={!playing && day >= lastDay}
          onClick={() => h.setPlaying(!playing)}>{playing ? <Pause size={15} /> : <Play size={15} />}</button>
      </div>
      {h.issues.isError ? <p role="alert">Falha ao consultar o arquivo. <button className={button} onClick={() => h.issues.refetch()}>Tentar novamente</button></p>
        : h.issues.isPending ? <p role="status">Consultando emissões…</p>
        : !selected ? <p>Sem emissão arquivada para este dia. Consulte as fontes na camada Detecções.</p>
        : <label className="block">Emissão · Brasília
            <select className={field} value={h.picked ?? ''} onChange={e => h.pick(e.target.value)}>
              {h.issues.data?.issues.map(issue => <option key={issue.run_id} value={issue.run_id}>{historyTime(issue.issued_at)} · {issue.training_outcome_end ? 'estadual fora do treino' : issue.reconstructed ? 'reconstituição' : 'emissão real'}</option>)}
            </select>
          </label>}
      <label className="block">Camadas
        <select className={field} value={h.layer} onChange={e => h.setLayer(e.target.value as HistoryLayer)}>
          <option value="overlay">Sobrepor previsão e detecções</option><option value="forecast">Previsão FireTrack</option><option value="observed">Detecções</option>
        </select>
      </label>
      {explorer}
      {failed ? <p role="alert" className="text-amber-200">Detecções indisponíveis nesta janela.</p>
        : !result && !h.issues.isError && <p role="status">Consultando detecções…</p>}
      {result?.ongoing && <p className="text-amber-200">Janela em andamento · observações parciais</p>}
      {result?.upcoming && <p className="text-white/70">Janela de observação futura</p>}
      <ForecastDisclosure title="Opções do histórico">
        <div className="space-y-3 pt-1">
          {selected && <>
            {selected.training_outcome_end && <p>Previsão histórica estadual. O treino usou observações até {historyTime(selected.training_outcome_end)} (Brasília).</p>}
            <p className="text-white/70">{selected.reconstructed && !selected.training_outcome_end ? 'Reconstituição calculada' : 'Previsão calculada'} em {historyTime(selected.generated_at)} · válida até {historyTime(selected.valid_to)}.</p>
            {result && <p className="text-white/70">Janela de {historyTime(result.start)} até {historyTime(result.end)} · Brasília</p>}
            <button className={button} aria-pressed={h.full} onClick={() => h.setFull(!h.full)}>{h.full ? 'Ver só o dia selecionado' : 'Ver as 24 horas da emissão'}</button>
          </>}
          <label className="block">Fonte das detecções
            <select className={field} value={h.source} onChange={e => h.setSource(e.target.value as HistorySource)}>
              <option value="">Todas as fontes</option><option value="INPE">INPE</option><option value="NASA_FIRMS">NASA FIRMS</option>
            </select>
          </label>
          {result && !result.detections.features.length && !result.upcoming && <p className="text-white/70">
            {result.sources_checked.some(id => !h.source || h.source === id) ? 'Nenhuma detecção registrada na consulta.' : 'Sem dados das fontes selecionadas nesta janela.'}
          </p>}
        </div>
      </ForecastDisclosure>
  </ForecastMenu>;
}
