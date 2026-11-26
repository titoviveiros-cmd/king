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
| Ausência contínua do jogador | 3 min → o torneio não volta | 3 min → abandono **definitivo**: a volta é recusada (`4014 TORNEIO_ABANDONADO`) e o bot assume o assento |
| Lobby sem humano | — | 5 min sem nenhum humano **conectado** → encerrado |
| Torneio sem nenhum humano ativo | (= ausência do único jogador) | 3 min → `interrompido`, motivo `abandono: …`, sem campeão, logo **sem XP**; sala e arquivo liberados |
| Retenção do encerrado | — | até 15 min (já existia; inalterada) |
| Botão de retorno | some sozinho (Home reavaliada a cada 10 s e na volta ao app) + aviso discreto | some sozinho após 3 min sem conexão + aviso discreto; a recusa 4014 apaga o registro |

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
- **Lobby:** um lobby com humano conectado e parado só expira pelo teto de 30 min. A regra de 5 min vale para lobby **sem nenhum humano conectado**.
