# KING — Abandono, expiração e retomada do mini-torneio (26/11/2026)

## 1. O defeito relatado
No ícone instalado (Production, **v0.1.1**), a Home ofereceu **"↩ Continuar mini-torneio"** para um torneio iniciado vários dias antes, e o retorno deixou continuar jogando.

## 2. Causa raiz (auditoria)
| Camada | O que foi visto | Papel no defeito |
|---|---|---|
| Mini-torneio **solo** (local, contra bots) | `apps/web/src/torneio/persistencia.ts`: o save `king:torneio` (esquema 1) **não tinha data**, por desenho ("nenhuma data"). `haTorneioParaContinuar()` oferecia o botão enquanto o save fosse íntegro e sem campeão, **para sempre**. | **CAUSA.** A Production servida (`assets/index-Cdc6c01p.js`, conferida em 26/11) contém `king:torneio` e "Continuar mini-torneio". |
| Torneio **online** | Não existe na Production: o bundle não tem `king:torneio-online` nem "Voltar ao torneio"; só no Preview do PR #19. No servidor: lobby expira em 30 min e andamento em 4 h. O "Voltar" guardava o código **sem data**. | Não causou o relato. Tinha a mesma lacuna de desenho: nenhum prazo de ausência por jogador. |
| Service Worker / cache | Não há SW: `/sw.js` devolve o `index.html`, e `identidadeWeb.test.ts` proíbe registro. A PWA é só o manifesto. | Nenhum. O botão vinha do `localStorage`, não de cache. |
| Multiplayer tradicional (`king:recovery`) | Reconexão própria da KingRoom. | Fora do escopo: não alterado. |
| Partida solo tradicional | Não tem save. | Não alterada. |

## 3. Regras implementadas (decisão do dono)
| Regra | Solo (local) | Online (servidor = autoridade) |
|---|---|---|
| Ausência contínua do jogador | 3 min → o torneio não volta | **5 min** (era 3; ver §7) → abandono **definitivo**: a volta é recusada (`4014 TORNEIO_ABANDONADO`) e o bot assume o assento |
| Inatividade (conectado, servidor jogando por ele) | — | **5 min** (novo, §7) → o mesmo abandono definitivo |
| Lobby sem humano | — | 5 min sem nenhuma **atividade** humana (799c176) → encerrado |
| Torneio sem nenhum humano ativo | (= ausência do único jogador) | **5 min** (era 3) sem nenhum humano ativo → `interrompido`, motivo `abandono: …`, sem campeão, logo **sem XP**; sala e arquivo liberados |
| Retenção do encerrado | — | até 15 min (já existia; inalterada) |
| Botão de retorno | some sozinho (Home reavaliada a cada 10 s e na volta ao app) + aviso discreto | some sozinho após **5 min** sem conexão + aviso discreto; a recusa 4014 apaga o registro |

**Online — detalhes:**
- **Quando a ausência começa:** na queda (`onDrop`) ou na saída (`onLeave`).
- **Onde fica gravada:** `ausencias` e `abandonos` no arquivo do torneio.
- **Reinício do servidor:**
  - não zera o contador de quem já estava ausente;
  - quem estava conectado começa a contar no boot (o servidor fora do ar não é abandono do jogador).
- **Ronda:** de 15 s.
- **A porta fecha no instante exato:** a checagem `podeVoltar` acontece no `onAuth`, no `onJoin`, no `onReconnect` e na entrada da mesa (`podeSentar`).
- **Mesas abertas depois do abandono:** o assento abandonado nasce como bot.
- **Quem abandonou:** fica livre para outro torneio.
- **Quem ficou:** segue normalmente.

**Solo — detalhes:**
- **Esquema 2:** `ativoEm` registra o último instante VISÍVEL.
- **Pulso:** renova a cada 10 s só com a tela visível, e nunca ressuscita um save vencido.
- **Volta do segundo plano:** a ausência medida é o maior valor entre `Date.now()` e `performance.now()`. O relógio monotônico não se altera quando a hora do celular muda.
- **Esquema 1 (v0.1.1):** sem data, conta como expirado.
- **Relógio voltado para trás:** mais de 60 s para trás expira.

## 4. Compatibilidade
- **Arquivo do torneio online:** os campos novos são opcionais. Arquivos antigos são lidos; um servidor anterior (rollback para 20af147) ignora os campos novos.
- **Protocolo:** `4014` é aditivo (`PROTOCOL_VERSION` continua 3). Um cliente antigo só mostra a frase genérica.
- **XP (PR #20, desligado):**
  - torneio `interrompido` nunca credita;
  - o abandonado senta como bot nas mesas seguintes (`participou = false`), então não ganha XP dessas mesas;
  - XP já conquistado (ledger) não é tocado.
  - Conferir de novo quando #19 e #20 forem integrados (INFERÊNCIA até lá).

## 5. Provas
- **Unidade:**
  - `apps/server/src/torneio/abandono.test.ts` (relógio controlado);
  - `apps/web/src/torneio/prazoDoTorneio.test.ts`;
  - `apps/web/src/torneio/online/prazoDeVolta.test.ts`.
- **Sala real (Colyseus + contas ES256 + disco):** `apps/server/src/rooms/torneioAbandono.test.ts`.
- **App buildado (Playwright + `page.clock`):** `apps/web/tests/prazoDoTorneio.spec.ts`. Cobre: vários dias depois, sessão v0.1.1, retorno antes de 3 min, botão que some sozinho, celular bloqueado mais e menos de 3 min, relógio atrasado.
- **Mutação:** sem a checagem de prazo, os testes reprovam (solo: 7 reprovações; servidor: 3 e 2).

## 6. Riscos residuais
- **Solo offline:** um relógio voltado para trás em menos de 3 min, entre fechar e reabrir o app, não é detectável sem servidor. O modo é local, sem XP e sem outros jogadores.
- **Online, botão pode sumir um pouco antes:** o botão usa o último "visto em" (pulso de 10 s), então pode sumir alguns segundos antes do servidor. Quem decide continua sendo o servidor.
- **Lobby:** (superado por 799c176) o lobby fecha com 5 min sem **atividade** humana, com ou sem gente conectada; o teto de 30 min continua.

## 7. Revisão de 27/11/2026 — online: 5 min e INATIVIDADE (branch `fix/abandono-torneio-5min`)
Decisão do dono, só para o torneio **online** (16 e 32, que exige 2+ humanos para começar). O solo não foi tocado aqui.

| Regra | Antes | Agora |
|---|---|---|
| Ausência (desconectado) | 3 min | **5 min** |
| Inatividade (conectado, o servidor jogando por ele) | não existia — jogava por ele para sempre | **5 min** → abandono definitivo |
| Torneio sem nenhum humano ativo | 3 min sem ninguém **conectado** | **5 min** sem ninguém **ativo** (ausente, inativo ou abandonado) |
| Lobby sem atividade humana | 5 min | 5 min (inalterado) |
| Retenção do resultado final | até 15 min | até 15 min (inalterado) |
| "Voltar ao torneio" no cliente | 3 min | **5 min**; textos dizem "5 minutos fora ou sem jogar" |

**A semântica da inatividade (`coordenador.ts`):**
- **Começa** na primeira decisão de mesa da conta — carta ou trunfo — que o servidor tomou por ela porque o prazo da vez esgotou (`#expirou` da KingRoom → `aoDecidirPeloHumano` → `marcarDecisaoAutomatica`), sem gesto dela depois.
- **Zera** com qualquer gesto humano DELA aceito na mesa: jogar carta, escolher trunfo, pedir ou desfazer a próxima mão (`aoGestoHumano` → `registrarGestoHumano`). No lobby vale a regra do lobby (entrar pelo código, bicho, confirmar, iniciar).
- **Não conta como gesto:** conexão aberta, ping/heartbeat, reconexão automática, entrar na mesa, jogadas de bot, o "pronto" automático do Placar. O "pronto" automático também não **inicia** a contagem (não é jogada).
- **Pausa** quando a mesa dela termina (esperar as outras mesas, eliminado assistindo, chegada à mesa seguinte), quando a mesa é perdida e reaberta, e no reinício do servidor. **Retoma** do ponto em que parou na próxima decisão tomada por ela. Esperar não acumula: só acumula o tempo com a mesa dela em jogo.
- **Prazo (5 min):** abandono definitivo, igual ao da ausência. A porta fecha no instante exato: `podeVoltar` inclui a inatividade, e a KingRoom recusa o gesto que chegue depois do prazo (`#portaDoTorneioFechada`), antes mesmo da ronda.
- **Retirada:** a ronda declara o abandono e retira a conta — na mesa em jogo, o assento passa ao bot na hora (assistência contínua, cortesia do bot; `retirarDoTorneio`), e as conexões dela (mesa e torneio) recebem `TORNEIO_ABANDONADO` e são fechadas. O relógio da vez de OUTRO humano não é reiniciado por isso.
- **Fim por falta de humano ativo:** ativo = conectado e sem inatividade correndo (quem espera com a inatividade pausada é ativo). Sem nenhum ativo por 5 min, contados de quando o ÚLTIMO deixou de estar ativo → `interrompido`, sem campeão, sem XP.
- **Gravado no arquivo:** `inativos` (conta → início, recuado do já acumulado) e `inatividadeAcumulada` (conta → ms pausados). Opcionais: arquivo antigo é lido (= sem inatividade) e um servidor anterior ignora os campos. Um arquivo com esses campos malformados é recusado inteiro, como os demais. Escrita em disco só nas transições (início de uma sequência, gesto que zera, pausa), nunca a cada carta.
- **Reinício:** a inatividade que corria é pausada no boot com o que já somava — o tempo fora do ar entra na conta de quem JÁ estava inativo (o reinício não zera nem dá prazo novo).

**Regra 2 (contexto, NÃO implementada no online):** torneio com só 1 humano não terá prazo. Hoje o online exige 2+ humanos para começar, então a regra não se aplica. Atenção para a integração com o PR #20: lá existe a flag `KING_TORNEIO_UM_HUMANO` (desligada); se for ligada, o prazo de 5 min valeria também para o humano único até a Regra 2 ser implementada.

**Provas (27/11/2026):** `torneio/abandono.test.ts` (relógio controlado: 4:59 volta, 5:00 bloqueia, inativo conectado, gesto zera, espera não conta, heartbeat/reconexão não contam, reinício, 16 e 32, arquivo antigo), `torneio/abandono5min.regressao.test.ts` (reprova contra a regra de 3 min), `rooms/torneioAbandono.test.ts` (sala real: inativo retirado da mesa e do torneio, 4014, o ativo segue até o campeão; gesto zera; reinício não zera), `web/.../prazoDeVolta.test.ts`.
