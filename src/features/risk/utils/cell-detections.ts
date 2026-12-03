import type { HistoryComparison, HistorySource } from '../api/useNationalHistory';
import { historyTime } from './local-forecast-format';

export function summarizeCellDetections(result: HistoryComparison, uf: string, cell: number, filter: HistorySource, scope: 'forecast' | 'live-forecast' | 'observation' = 'forecast') {
  const detections = result.detections.features.filter(({ properties: p }) =>
    p.uf === uf && p.cell_no === cell && (scope === 'observation' || result.reconstructed || p.prospective));
  const providers = (['INPE', 'NASA_FIRMS'] as const).map(id => {
    const included = !filter || filter === id;
    const available = included && (result.sources_checked.includes(id) || result.sources[id] > 0);
    const records = detections.filter(({ properties: p }) => p.sources.includes(id));
    const latest = records.at(-1)?.properties.detected_at;
    return {
      id,
      count: available && !result.upcoming ? records.length : null,
      note: !included ? 'Fora do filtro' : result.upcoming ? 'Janela futura' : !available ? 'Sem dados disponíveis'
        : latest ? 'Última em ' + historyTime(latest) : result.ongoing ? 'Sem registro até agora' : 'Sem registro na janela',
    };
  });
  const total = detections.length;
  const quantity = total.toLocaleString('pt-BR') + (total === 1 ? ' detecção' : ' detecções');
  const label = result.upcoming ? 'Janela de observação futura'
    : !providers.some(p => p.count !== null) ? 'Sem dados de detecção na janela'
    : scope === 'live-forecast' && !result.reconstructed && result.generated_at
      ? quantity + ' após o cálculo (' + historyTime(result.generated_at) + ')'
    : total === 0 ? '0 detecções na janela selecionada' : quantity + ' na célula';
  return { providers, label };
}

export type CellDetections = ReturnType<typeof summarizeCellDetections>;
