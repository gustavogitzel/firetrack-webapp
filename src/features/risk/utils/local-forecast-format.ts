const brasilia = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo',
});
export const formatNationalTime = (iso: string) => brasilia.format(new Date(iso)) + ' (Brasília)';

const shortBrasilia = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo',
});
export const historyTime = (iso: string) => shortBrasilia.format(new Date(iso));
