# React + TypeScript + Vite

## Ensaio local da previsão de risco

Para verificar o contrato da história 5.4, instale as dependências com `npm ci` e execute `npm test`. Os testes leem nove respostas HTTP sintéticas da API de risco. O [manifesto](tests/fixtures/risk/manifest.json) registra a rota, o status, o tipo de conteúdo, a origem e o SHA-256 de cada amostra. As fixtures ficam restritas aos testes.

Para ensaiar a leitura HTTP, suba a API de risco do banco descartável na porta 8540 conforme o fechamento P54-00 do backend FireTrack. Na raiz deste webapp, execute:

```sh
npm run dev -- --mode risk-rehearsal
```

Abra `http://127.0.0.1:5173/api/v1/risk/status` e consulte `/api/v1/risk/forecasts?horizon_hours=24` na mesma origem. Repita com 48 e 168. O modo `risk-rehearsal` usa o cliente HTTP e a variável pública `VITE_API_BASE_URL` do projeto. O proxy local encaminha as rotas de risco para a porta 8540. Para exercitar também as rotas públicas de telemetria, eventos, meteorologia e dados espaciais, disponibilize a API integrada de desenvolvimento em `127.0.0.1:8000`. Os destinos e as portas deste modo são locais.

Para testar a mesma configuração com os arquivos compilados, use `npm run build -- --mode risk-rehearsal` e `npm run preview -- --mode risk-rehearsal`. Encerre o servidor de desenvolvimento antes de abrir o preview, pois ambos usam a porta 5173. Para o build de distribuição, use `npm run build`.

Com o servidor **de desenvolvimento** e a API do ensaio ativos, execute `npx playwright install chromium` uma vez e `npm run test:rehearsal` em cada cenário SQL. Quem já tem o Google Chrome instalado pode executar o teste com `PLAYWRIGHT_CHANNEL=chrome` no ambiente. O teste usa o módulo Axios real do webapp em um navegador e identifica o cenário pelo run restaurado.

Nos dados gravados, a emissão disponível tem nove células próximas de 0° de longitude e latitude por horizonte. A retirada retorna `available=false` no status e HTTP 503 na consulta atual. A previsão sintética continua consultável pelo identificador histórico. Para reproduzir a validade em testes com relógio controlado, use o `scenarioTime` da respectiva fonte no manifesto.

### Risco Futuro no mapa

No modo `risk-rehearsal`, abra **Camadas & Satélites**, ligue **Risco Futuro** e volte ao mapa. Abra **Risco Futuro · 24 h** e mova **Horizonte da previsão** por toque, mouse ou setas do teclado para escolher 24 h, 48 h ou 7 dias. A legenda mostra as quatro classes e as datas locais com fuso. Cada janela começa na emissão indicada. O controle **Evolução Temporal** continua filtrando as observações passadas.

Para interpretar a previsão de uma área, selecione seu ponto no mapa ou escolha **Células visíveis → Ver célula**. O detalhe informa classe, validade, versão do modelo, ressalvas e fonte. A pontuação ordena o risco relativo, e a ocorrência de incêndio é incerta. **Fonte e limitações** reúne as informações da API e a licença. A grade acompanha o recorte do mapa tanto em Eventos quanto em Focos.

Em **Consultar histórico**, confirme o identificador sugerido ou informe o de outra emissão pública e escolha **Abrir histórico**. O mapa identifica o modo histórico e usa a emissão escolhida nos três horizontes. **Voltar à previsão atual** consulta a publicação vigente. Quando uma publicação é retirada, as células correntes saem do mapa e o histórico depende dessa escolha explícita.

O controle requer `VITE_RISK_FORECAST_ENABLED=true` na configuração de build. O modo de ensaio já define esse valor. A distribuição padrão mantém a funcionalidade desabilitada. Os testes do mapa em `npm run test:client` usam HTTP controlado, e `npm run test:rehearsal` verifica a inserção das células da API com PostGIS no mapa.

### Cliente de leitura da previsão

A feature `src/features/risk` oferece três hooks. `useRiskStatusQuery` consulta a disponibilidade pública, `useRiskRunQuery` obtém o detalhe de uma emissão conhecida e `useRiskForecastsQuery` entrega a coleção completa de um horizonte. Os três devolvem `state` (`disabled`, `loading`, `ready` ou `error`) e uma ação `refetch`. Use `data` no estado `ready`. Em `error`, `error.kind` distingue falha de rede, resposta inválida, emissão indisponível, consulta inválida e os demais erros públicos.

```tsx
const current = useRiskForecastsQuery({ mode: 'current', horizonHours: 24, bbox }, layerEnabled, displayedRunId);
const historical = useRiskForecastsQuery({ mode: 'historical', horizonHours: 48, runId }, historyEnabled);
```

`bbox` é opcional e segue a ordem oeste, sul, leste, norte. Também são opcionais `regionId`, `classLabel` e `limit` (tamanho de página). Ao mudar o horizonte, o mapa pode passar o ID da emissão que estava exibindo em `displayedRunId`. Quando a leitura corrente encontra uma nova emissão, `data.headChanged` informa a mudança. O consumidor recebe somente a coleção consolidada e pode distinguir um recorte vazio de indisponibilidade. Uma leitura histórica exige `runId` explícito.

Com Chromium instalado, execute `npm run test:client` para exercitar os hooks, a paginação e as transições de estado com HTTP simulado. Esse comando inicia seu próprio Vite de teste. O ensaio separado `npm run test:rehearsal` verifica o cliente contra a API com o banco restaurado e pagina as nove células nos três horizontes.

This template provides a minimal setup to get React working in Vite with HMR and some Oxlint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the Oxlint configuration

If you are developing a production application, we recommend enabling type-aware lint rules by installing `oxlint-tsgolint` and editing `.oxlintrc.json`:

```json
{
  "$schema": "./node_modules/oxlint/configuration_schema.json",
  "plugins": ["react", "typescript", "oxc"],
  "options": {
    "typeAware": true
  },
  "rules": {
    "react/rules-of-hooks": "error",
    "react/only-export-components": ["warn", { "allowConstantExport": true }]
  }
}
```

See the [Oxlint rules documentation](https://oxc.rs/docs/guide/usage/linter/rules) for the full list of rules and categories.
