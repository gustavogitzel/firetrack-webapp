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

### Aceite técnico isolado do mapa compilado (P54-04)

O aceite abre a página inicial do webapp compilado em `http://127.0.0.1:5173`. O modo `risk-rehearsal` incorpora essa origem em `VITE_API_BASE_URL` e habilita o controle com `VITE_RISK_FORECAST_ENABLED=true`. O preview encaminha as leituras de risco à API congelada na porta 8540 e as de focos e eventos à API integrada na porta 8000. Cada API usa seu próprio PostgreSQL/PostGIS descartável. O banco observacional contém um foco VIIRS sintético, vinculado a um evento na área da grade e consultável durante a retirada e a recuperação. Mapas-base e meteorologia são controlados pelo teste. [Configuração do modo de ensaio](.env.risk-rehearsal) · [Rotas do proxy](vite.config.ts)

**Preparação.** Na raiz do webapp, execute `npm ci`. Instale o Chromium com `npx playwright install chromium` ou, para usar o Chrome já instalado, defina `$env:PLAYWRIGHT_CHANNEL = 'chrome'` no PowerShell da execução. O backend requer o ambiente Python 3.12 da aplicação com Uvicorn, Docker com contêineres Linux, Docker Compose V1, a imagem congelada e os dumps preservados. No checkout do FireTrack, `docs/epic5/evidence/p54-00/environment.md` documenta as identidades e o preparo das imagens. Deixe as portas locais 5173, 8000 e 8540 disponíveis.

**Execução completa.** Em PowerShell, a partir da raiz do **backend FireTrack**, ajuste os caminhos para o webapp, os arquivos preservados e uma nova pasta de resultados.

```powershell
$archives = (Resolve-Path '../FireTrack-preservation-20261109').Path
$compose = Join-Path $archives 'codex-h53-p53-04-20261116/tools/docker-compose-Windows-x86_64.exe'
.\.venv\Scripts\python.exe -B docs/epic5/evidence/p54-04/acceptance.py --webapp ../firetrack-webapp --archives $archives --compose $compose --output ../p54-04-ensaio-01
```

O executor compila o webapp no modo de ensaio, serve o preview e alterna os catálogos sintéticos. No cenário disponível, o mapa mostra nove células em cada horizonte e informa quando o recorte fica vazio. Na retirada, o mapa remove as células atuais e permite abrir explicitamente a emissão histórica. Na recuperação, a publicação disponível volta a fornecer as nove células. A pasta de resultados reúne as medições e as capturas do navegador. Para inspecionar um único cenário com a API e o preview já ativos, execute o comando abaixo na raiz do webapp.

```powershell
$env:RISK_ACCEPTANCE_SCENARIO = 'available'
npm run test:acceptance -- compiled-map.spec.ts --output test-results/p5404-available
```

O comando de cenário único usa telemetria simulada por padrão. O executor completo define `P54_SQL_OBSERVATIONS=1` e sobe a API observacional para testar as rotas reais. Para a retirada, restaure o cenário `withdrawn`, ajuste `RISK_ACCEPTANCE_SCENARIO` e use outra pasta de saída. O recorte do ensaio fica próximo de longitude e latitude 0,0135°. O teste sincroniza o navegador com o relógio da base de risco. No cenário disponível são 00h01 UTC de 01/03/2027. No retirado são 12h01 UTC de 03/03/2027. A emissão pode ser exibida como atual por até 24 horas, inclusive ao selecionar a janela de sete dias. As medições de páginas, bytes e tempo de exibição descrevem o perfil local de nove células. A liberação pública depende da validação prospectiva de 90 dias e dos critérios operacionais previstos para a P54-05.

Nesta revisão da API observacional, o catálogo opcional `/api/v1/anomalies/satellites` responde 404 e o filtro mostra **Lista indisponível**, inclusive com o risco desligado. O aceite verifica as consultas de focos, atualização da base, eventos e detalhe do evento.

**Desligamento.** Na sessão do mapa, desmarque **Camadas & Satélites → Risco Futuro**. A grade, os pontos, a seleção e os controles de previsão saem de cena. Os controles de observações continuam disponíveis. Para desabilitar o recurso em um ambiente, defina `VITE_RISK_FORECAST_ENABLED=false` na configuração de **build**, recompile com a `VITE_API_BASE_URL` desse ambiente e sirva a nova distribuição. Reabra a página, entre em **Camadas & Satélites** e confira a ausência do controle e de requisições a `/api/v1/risk/*` na aba de rede. As variáveis `VITE_*` são públicas e entram nos arquivos distribuídos durante a compilação.

### Habilitação por ambiente e reversão (P54-05)

O aceite público está pendente da coorte de 90 dias, dos gates e do piloto operacional da história 5.3. A distribuição pública prevista mantém `VITE_RISK_FORECAST_ENABLED=false`. A operação registra quem autorizou a exposição, a origem HTTPS, o identificador da emissão, as versões dos três modelos e o artefato para reversão no runbook `docs/epic5/OPERACAO_MAPA_5_4.md` do backend.

Para ensaiar a mudança em loopback, use o executor `docs/epic5/evidence/p54-05/rollout.py` do FireTrack. Ele compila o mesmo candidato em modo `production` com a flag ligada e desligada, serve os arquivos na mesma origem e consulta a API de risco e a de observações com PostGIS descartável. O rollback usa exatamente os arquivos da distribuição padrão preservada na P54-04, verificados por SHA-256. Uma aba que já está aberta usa o código anterior até a recarga. O ensaio verifica esse comportamento no navegador e confirma que a versão restaurada exibe focos sem gerar leituras de risco.

No ambiente alvo, a base `VITE_API_BASE_URL` precisa atender também às observações. O operador configura HTTPS e o encaminhamento de `/api/v1/risk/*` no próprio ambiente. O proxy do Vite pertence ao ensaio local. Para desabilitar por ambiente, distribua a variante compilada com a flag desligada ou restaure o build anterior, revalide o HTML de entrada e mantenha disponíveis os arquivos versionados referenciados por abas abertas.

### Risco Futuro no mapa

No modo `risk-rehearsal`, abra **Camadas & Satélites**, ligue **Risco Futuro** e volte ao mapa. Abra **Risco Futuro · 24 h** e mova **Horizonte da previsão** por toque, mouse ou setas do teclado para escolher 24 h, 48 h ou 7 dias. A legenda mostra as quatro classes e as datas locais com fuso. Cada janela começa na emissão indicada. O controle **Evolução Temporal** continua filtrando as observações passadas.

Para interpretar a previsão de uma área, selecione seu ponto no mapa ou escolha **Células visíveis → Ver célula**. Pelo teclado, use **Tab** para alcançar a lista, as setas para escolher uma célula, **Tab** e **Enter** para abrir o detalhe e **Esc** para voltar ao controle de risco. O detalhe informa classe, validade, versão do modelo, ressalvas e fonte. A pontuação ordena o risco relativo, e a ocorrência de incêndio é incerta. **Fonte e limitações** reúne as informações da API e a licença. A grade acompanha o recorte do mapa tanto em Eventos quanto em Focos.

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

## Executar o mapa com os dados populados

Instale Git, GNU Make, Docker com Compose e Node.js 22.12 ou superior com npm. Mantenha o Docker em execução. Use dois terminais a partir da mesma pasta.

1. Prepare o banco, os modelos das 27 UFs e as previsões no backend. Aguarde o término da carga.

   ```sh
   git clone https://github.com/Gamocuso-lab/FireTrack.git
   cd FireTrack
   make populate-local
   ```

   Se o executável do Compose for `docker compose`, use `make populate-local DC="docker compose"`. A primeira execução baixa as fontes públicas, treina os modelos estaduais e publica o histórico desde 1º de novembro de 2026 e a previsão vigente.

2. No segundo terminal, inicie o frontend do mapa.

   ```sh
   git clone https://github.com/gustavogitzel/firetrack-webapp.git
   cd firetrack-webapp
   make install
   make dev-estadual
   ```

3. Abra o [mapa local](http://127.0.0.1:5173). Consulte **Risco Futuro** para a emissão vigente. Na **Linha do Tempo**, selecione **12m**, ative **Previsões** e escolha um dia a partir de novembro de 2026 para comparar observações e alertas. Os pontos roxos acompanham o mesmo rastro temporal das detecções. Para verificar a carga ou retomar uma execução interrompida, consulte o [guia do backend](https://github.com/Gamocuso-lab/FireTrack/blob/main/docs/epic5/POPULACAO_LOCAL_ESTADUAL.md).
