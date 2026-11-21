# KING — Arquitetura

## Princípio
Camadas isoladas; lógica crítica nunca no cliente. O **servidor é a autoridade**: decide
distribuição, vazas, pontuação, turno, trunfo e vencedor. O cliente apenas **representa**.

## Camadas (seção 58 do Prompt Mestre)
| Camada | Responsabilidade | Estado |
|--------|------------------|--------|
| **Game Engine** | Regras puras, determinísticas, testáveis. Sem UI/rede. | ✅ implementado (`packages/engine`) |
| **Multiplayer Engine** | Salas, matchmaking, sincronização autoritativa, reconexão, timeout. | ⏳ Fase 6 (`apps/server`, Colyseus) |
| **Presentation** | UI, game feel, animações, partículas. | 🔵 Fase 4–5 em curso (`apps/web`, React) — ritmo em `game/timings.ts` |
| **Audio** | Música / efeitos / haptics (controles separados). | ✅ implementado (`apps/web/src/audio`, procedural) |
| **Persistence** | Perfil, XP, progressão, cosméticos. | ⏳ Fase 7 |
| **Analytics** | Eventos desacoplados. | 🟡 instrumentado na Fase 4F (`apps/web/src/analytics`, PostHog anônimo atrás de adaptador) — **desligado em Production** até a 4F-B; ver [KING-ANALYTICS.md](KING-ANALYTICS.md) |
| **Social** | Amigos, convites, emotes, compartilhamento. | ⏳ Fase 7 |

## Stack (decidida)
- **Web:** React + TypeScript + Vite. Empacotamento em app via **Capacitor** (Android/iOS),
  mesma base de código. Orientação de gameplay: **Landscape**.
- **Servidor:** Node.js + **Colyseus** (salas em tempo real, sincronização de estado, reconexão).
- **Monorepo:** npm workspaces (`packages/*`, `apps/*`).

## Game Engine (`packages/engine`) — API pública
Motor puro; simula partida inteira **sem renderizar tela**. Determinístico por semente.

| Função | Papel |
|--------|-------|
| `createMatch(players, seed)` | Cria a partida; define assentos e P0. |
| `startNextHand(m)` | Embaralha (determinístico) e distribui a próxima das 10 mãos. |
| `selectTrump(m, seat, trump)` | Escolha de trunfo nas mãos positivas (só o assento da rotação). |
| `legalCardsFor(m, seat)` | Cartas legais do jogador da vez (servir/baldar/contrato). |
| `playCard(m, seat, card)` | Valida e aplica a jogada; resolve a vaza; avança. Lança erro se ilegal. |
| `rankings(m)` | Classificação com empate = mesma posição. |
| `rankFrom(players, cum, neg, pos)` | Classifica quaisquer saldos (usado p/ o ranking **anterior** à mão). |
| `handBreakdown(kind, tricks)` | Explica a pontuação: o que cada assento capturou e quanto valeu. |
| `handSummary(m)` | Pacote do **Placar entre-mãos**: delta, ranking antes/depois, trunfo, próximo contrato. |
| `matchStats(m)` | Destaques da partida: melhor/pior mão, negativas ilesas, quem levou o K♥, margem. |
| `matchWinners(m)` | Assento(s) campeão(ões). |
| `publicView(m, seat)` | **Visão redigida** para o cliente (informação oculta — sem mãos alheias). |
| `simulateMatch(m, rng)` | Driver de simulação legal-aleatória (Fase 3 / testes). |

> O Placar **não recalcula nada**: `handSummary` é a fonte única do que aparece entre as mãos
> (e no fim da partida). A apresentação só formata texto pt-BR.

Módulos: `cards.ts` (baralho/força), `contracts.ts` (10 contratos + pontuação), `stats.ts` (destaques),
`rules.ts` (legalidade + resolução de vaza), `match.ts` (máquina de estado), `sim.ts` (simulação).

## Identidade do jogador (`seat`) — regra arquitetural
Regra **invariante** de todo o KING (motor, UI e futuro multiplayer/persistência):

- **`seat` (0–3) é a identidade estável do jogador.** Toda estrutura de dados — mão, pontuação,
  cumulativo, negativas/positivas, avatar, nome, estatísticas, snapshot de reconexão — é
  **indexada por assento**. O assento não muda durante a partida.
- **Ranking / posição é SOMENTE ordenação de apresentação.** `rankings(m)` devolve as linhas
  **ordenadas por classificação** (1º, 2º, …), com empate = mesma posição. Essa ordem serve
  apenas para desenhar a lista na tela.
- **NUNCA indexar dado persistente ou de gameplay pela posição visual do ranking.** Usar o índice
  de uma linha de `rankings()` como se fosse o assento **troca os dados entre jogadores**. Cada
  `RankRow` carrega o seu `seat` — é por ele que se buscam nome, avatar, cor e pontuação.

> **Origem da regra (regressão real):** um vetor do Placar Final foi indexado pela posição do
> ranking em vez do assento e a pontuação de dois jogadores apareceu trocada na tela do Tito.
> Correção: todo vetor do Placar Final passa por
> [`placarFinalDados.ts`](../apps/web/src/ui/placarFinalDados.ts) (só produz vetores **por
> assento**), com regressão em `placarFinalDados.test.ts`. Ver [KING-TEST-PLAN.md](KING-TEST-PLAN.md).

## Multiplayer autoritativo (Fase 6)
- Fluxo por sala: o servidor mantém `MatchState`; clientes enviam **intenções** (`playCard`,
  `selectTrump`) e recebem `publicView` + eventos.
- **Informação oculta:** cada cliente recebe só a própria mão + o que é público. Nunca enviar
  as mãos dos adversários (nem "escondidas" no frontend).
- **Segurança (seção 64):** nunca confiar em pontuação, carta, ordem, timer ou resultado
  vindos do cliente. Validar tudo na autoridade (`playCard` já lança erro em jogada ilegal).

## Reconexão (seção 39)
Tratada como funcionalidade central: autenticar → localizar partida → obter **snapshot
autoritativo** (`publicView`) → reconstruir mesa → reorganizar cartas → retomar estado.
Mensagem "Reconectando à partida…" (nunca `WebSocket disconnected`).

## Lobby / Ready (sala privada) — regra oficial
Fonte única de verdade UI × multiplayer:
- A sala tem **exatamente 4 assentos**.
- **Código da sala: exatamente 4 dígitos numéricos** (`0000`–`9999`), **string do começo ao
  fim**. Zeros à esquerda são significativos: `0315` ≠ `315`. Nenhum ponto da cadeia — código,
  `roomId`, `recoveryToken`, input do frontend — pode convertê-lo para número. O código **é** o
  `roomId` do Colyseus, e a colisão é resolvida verificando as salas **vivas** (10.000
  combinações; o retry é o mecanismo, não uma formalidade).
- **Composição oficial da mesa:** 4 assentos, **de 2 a 4 humanos**, bots completando o resto.
  As combinações válidas são **4 humanos**, **3 + 1 bot** e **2 + 2 bots**.
  **1 humano + 3 bots NÃO inicia** — sala privada com uma pessoa só é o modo local com passos a
  mais, e esse já existe sem servidor nenhum.
- Cada **jogador humano** precisa marcar **PRONTO**.
- **Bots** são **automaticamente prontos** — ao entrar no lobby e a cada fim de mão. Bot não
  marca nada e nunca segura o consenso.
- **Quem manda nos bots é o ANFITRIÃO** (o primeiro humano a entrar; se ele sai no lobby, o posto
  passa ao próximo humano sentado). Só ele adiciona e remove bots, e só **antes** de a partida
  começar. **A verificação é do servidor** (`#autorizarGestaoDeBot`): esconder o botão de quem
  não é anfitrião é apresentação, recusar a mensagem é autorização.
- **O início é AUTORITATIVO e por consenso:** o servidor inicia a partida — exatamente uma vez —
  quando **os 4 assentos estão ocupados, há pelo menos 2 humanos E todos os humanos estão
  prontos**. **O anfitrião NÃO tem autoridade especial para iniciar o gameplay**; sua autoridade
  se limita à composição da mesa.
- Na UI, o botão do anfitrião pode continuar rotulado **COMEÇAR** em vez de **PRONTO** — é decisão
  de apresentação, e o efeito no servidor é o mesmo READY de todo mundo.
- Assento vazio comunica disponibilidade com **ação principal "Convidar"** + ação secundária
  discreta **"Adicionar bot"** (convidar pessoa ≠ adicionar IA). Assento de bot oferece
  **"Remover"** ao anfitrião, para dar o lugar a uma pessoa que chegou depois.
- Status contextual abaixo do CTA é **dinâmico e não técnico** (ex.: "2 vagas disponíveis",
  "Aguardando Bia ficar pronta…", "Todos prontos!").
- Entrada/saída de jogador preserva o motion: entra → card com pop/stagger + som social curto;
  sai → saída suave; bot adicionado → feedback próprio, distinto de humano.

### Convite por link (Fase 7)
- **Formato:** `https://playkingcards.com.br/?sala=CODIGO`, só os 4 dígitos da regra acima. A
  origem é FIXA (no app nativo `location.origin` é `localhost`). Qualquer outra coisa (letra,
  tamanho errado, endereço, parâmetro repetido) é **link inválido**: nunca vira URL,
  redirecionamento nem texto na tela. Módulo puro: `apps/web/src/net/convite.ts`.
- **Limpeza imediata:** `capturarConvite()` roda no `main.tsx` **antes** de `iniciarAnalytics()`.
  Ele lê o parâmetro e o apaga da barra com `history.replaceState`, sem recarregar e sem entrada
  nova no histórico. Recarregar abre a Home de sempre; voltar não traz o link de volta.
- **Nenhuma entrada automática:** a Home abre o painel "Jogar com amigos" com o código preenchido
  e o foco em "Entrar na sala" (rolagem mínima), e **só o toque entra**. O e2e prova que nenhum
  pedido chega ao servidor do jogo antes dele. O preparo vale uma vez: voltar de uma partida abre
  a Home de sempre.
- **Falha na entrada** (sala cheia, encerrada, inexistente): o app volta para o painel com o
  motivo escrito, o apelido e o código mantidos. A frase sai do código numérico do erro do
  Colyseus (`code`), e não só do texto.
- **Botão Convidar no lobby,** na mesma linha do código (largura, não altura):
  - usa a folha de compartilhar quando existe: `url` = o link, texto sem o link;
  - senão copia "Vem jogar KING comigo 👑 / Entre na minha sala: <link>";
  - se tudo falhar, pede para ditar o código;
  - o retorno aparece no próprio botão.
- **Privacidade:** o código vive só no campo da Home e na conexão com o servidor; nunca no
  analytics (ver KING-ANALYTICS.md §4).
- **Fora desta fase:** deep link nativo (App Link / Universal Link) fica para a fase mobile/RC.
  No celular, o link abre no navegador, onde o convite funciona.

## Timeout (seção 40)
Política parametrizável: tempo normal → aviso → crítico → ação após timeout. Nunca travar a
partida indefinidamente; nunca curto a ponto de prejudicar iniciantes.

### Pausas de apresentação que o servidor conhece (cinemática longa)
Duas cenas param a Mesa e o servidor sabe disso, para não cobrar o tempo delas de ninguém nem
deixar um bot agir por trás delas. Os números vivem em `apps/web/src/game/timings.ts` /
`apps/web/src/ui/UltimaMao.tsx` (cliente) e `apps/server/src/match/tempos.ts` (servidor), e testes
de contrato reprovam se os dois lados se separarem (`cinematica.test.ts`, `prazoIntegral.test.ts`,
`ultimaMao.test.ts`).

Ajuste de 21/11 (teste visual do dono, PR #16): a cena do Rei e o anúncio da Última Mão ficaram
0,8 s mais curtos. Coluna "Antes" = valores anteriores à cinemática longa; "PR #18" = os da
cinemática longa; "Agora" = os em vigor.

| Momento | Antes | PR #18 | Agora | O que o servidor faz com o número |
|---|---|---|---|---|
| Rei de Copas capturado — cena | 2000 ms | 5000 ms | 4200 ms | nada (é do cliente) |
| Rei de Copas — destaque na mesa | 1350 ms | 1350 ms | 1350 ms | nada |
| Rei de Copas — pausa (`leituraDaVazaKing`) | 3400 ms | 6500 ms | 5700 ms | espelho da fila; a vaza do K♥ **encerra a mão 5**, então a decisão seguinte é o READY do Placar — nenhum prazo de jogada é estendido |
| Última Mão — anúncio (`aberturaDaUltimaMao`) | 3720 ms | 6000 ms | 5200 ms (4780 + 420 de saída) | soma ao prazo da 1ª decisão da mão 10 (decai desde o início da mão) e segura o bot pelo mesmo tempo |
| Placar da mão do Rei (`pisoDoPlacarDoRei`) | 8000 ms do fim da mão (~1,5 s de Placar depois da cena) | 11500 ms da entrada | 10700 ms da entrada da vaza do K♥ na mesa (≥ 4,6 s de Placar + 0,4 s de folga) | piso do avanço da mão 5→6: vale para o consenso dos quatro, para o auto-ready e para o prazo do READY |

**Piso do Placar da mão do Rei.** O piso geral do Placar (`pisoDoPlacar`, 8000 ms) conta do fim da
mão no servidor e vale nas outras nove mãos, sem mudança. Na mão 5 (`no-king`) o servidor usa
`placarLiberadoEm` (`apps/server/src/match/pisoDoPlacar.ts`): `max(fim + 8000, entradaDaVazaDoK♥ +
10700)`, em que a entrada vem do espelho da fila do cliente (`publicarNoEspelho`) — se a vaza do K♥
esperou a cadência, a cena e o Placar começam depois, e o piso anda junto. A latência de rede não
entra: o Placar e o avanço chegam com o mesmo atraso. Confirmações antecipadas (inclusive de
cliente antigo, que manda a mesma mensagem) e o auto-ready não encurtam o piso; a reconexão não o
reinicia (o instante é gravado uma vez por mão) e, com os quatro prontos, uma queda/volta no meio
rearma o avanço em vez de deixá-lo sem relógio. No SOLO quem segura é o cliente
(`apps/web/src/game/placarDoRei.ts`): "Próxima mão" nasce desabilitado e o hook ignora pedido antes
de `pausaAte() + (10700 − 5700)`. Testes: `match/pisoDoPlacar.test.ts`, `rooms/placarDoRei.test.ts`,
`cinematica.test.ts` (contrato web × servidor), `ui/placarDoRei.test.tsx`, `tests/reiCapturado.spec.ts`.

**Compatibilidade.** `PROTOCOL_VERSION` (3) e as mensagens não mudam; mudam só durações.
- *Servidor novo + cliente antigo* (web de Production atual, AAB 0.1.1): na mão 5 o Placar fica
  ≥ 4,6 s mesmo que o cliente antigo confirme no primeiro instante — quem segura é o servidor; o
  cliente antigo só vê "Estou pronto" aguardando um pouco mais. Na
  mão 10 o cliente antigo termina o anúncio em ~3,7s e a mesa espera ~2,3s a mais pelo primeiro
  bot, ou o humano da vez vê ~2,3s a mais no relógio. Só espera — o cliente não tem heurística de
  "conexão lenta" por silêncio (o único prazo do cliente é o de ENTRAR na sala).
- *Cliente novo + servidor antigo*: online, na mão 5 volta o comportamento antigo (~1,5 s de Placar
  depois da cena, porque quem segura online é o servidor); o solo já segura no cliente. Na mão 10 o servidor antigo só
  segura o bot por 3,72s: ele decide durante o anúncio de 6s. A Mesa não mostra nada por trás do
  véu (a fila represa e apresenta depois), mas quem tiver a vez aberta durante o anúncio perde até
  ~2,3s do próprio prazo. É o único caso ruim.
- *Ajuste de 21/11 (5200/5700/10700) em transição.* Web nova + servidor antigo (6000/6500/11500):
  só espera — na mão 10 o servidor segura o bot 0,8 s depois do anúncio; na mão 5 o Placar fica
  5,8 s. Servidor novo + web antiga: na mão 10 o anúncio antigo (6 s) passa 0,8 s do respiro do
  servidor, e quem tem a vez perde até 0,8 s do prazo; na mão 5 o Placar fica 4,2 s (abaixo da
  meta de 4,6 s). Por isso a ordem segura é **web antes do servidor**.

**Ordem de deploy:** servidor primeiro, web depois (o AAB pode ficar como está). Para reverter, a
ordem inversa: web primeiro, servidor depois.

## Roadmap aprovado (auditoria de 18/08/2026)
1. ✅ **Milestone 2 — Placar Final** + áudio + ciclo de testes/build. Integrado à `main`.
2. ✅ **Milestone 3 — Bot Normal V1** (22/08/2026). Heurístico, sem busca em árvore nem modelo de
   oponente, como determinado. Validado em holdout cego, integrado à Mesa e aprovado em gameplay
   real no iPhone. Ver "Bots" abaixo.
3. **Multiplayer autoritativo** (Colyseus) — próxima prioridade.

> **Trava do áudio: LIBERADA.** A identidade sonora foi julgada por ouvido em aparelho real
> (iPhone, partida completa, 22/08/2026) e aprovada. O multiplayer não está mais bloqueado por
> ela.

## Bots (seção 41)
Usam a **mesma API do motor** e **nunca** informação oculta (isso seria cheat).

### Bot Normal V1 — ✅ VALIDADO · ✅ INTEGRADO À MESA · ✅ TESTADO NO IPHONE · ✅ CONGELADO

Validação: benchmark de calibração + **holdout cego** com critérios pré-registrados
(10/10 cumpridos, 5000/5000 partidas íntegras, Δ FINAL +240,52 fora da amostra contra +239,87
dentro — 0,27% de diferença, sem sinal de sobreajuste).

| arquivo | papel |
|---|---|
| `botView.ts` | **Fronteira anti-cheat.** `buildBotView(m, seat)` é a ÚNICA ponte entre o `MatchState` e a decisão. Como `chooseNormalCard(view: BotView)` não importa `MatchState`, trapaça é impossível **por tipagem**, não por disciplina. |
| `botNormal.ts` | Heurística das 6 negativas (faixas SAFE/RISK/WIN + passivo por contrato), das 4 positivas (conquista de vaza, corte, reconhecimento de *master*) e a escolha de trunfo, incluindo Sem Trunfo. |
| `bot.ts` | **Baseline** preservado como referência interna de benchmark e regressão. **Não é uma dificuldade oferecida ao jogador.** |
| `botNormalBenchmark.test.ts` | Bateria pareada reproduzível (`BENCH=1`, `BENCH_SEED_START`/`BENCH_SEED_COUNT`). |

**Congelado:** `botNormal.ts` e `botView.ts` não mudam sem repetir a validação inteira — isso
inclui heurísticas, pesos, escolha de trunfo e Sem Trunfo. O Sem Trunfo (Δ ≈ −15 em ~4,2% das
escolhas) está registrado como oportunidade de um **V2**, não como defeito a corrigir agora.

**Níveis de dificuldade (futuro, NÃO implementado):** FÁCIL / NORMAL / DIFÍCIL. O Bot Normal V1
desta `main` é a **referência oficial do nível NORMAL**.

O driver `sim.ts` segue sendo apenas base técnica de simulação — nunca foi um bot de jogo.

## Determinismo
Embaralhamento por semente (`createRng`, mulberry32) combinada com o número da mão. Mesma
semente ⇒ mesma partida — essencial para testes, reprodução de bugs e autoridade.

A base web expõe isso em `?seed=N`: fixa a semente da partida solo. Serve para reproduzir um
bug relatado e para revisar uma tela específica sem depender de sorte (foi assim que o cenário
de vitória do jogador local foi montado para validar o Placar Final).
