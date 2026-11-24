# KING — XP proporcional por modalidade (PR #20, desligado)

> Valores **candidatos**, com as decisões D1–D5 do dono (23/11/2026). Nada está ligado.
> - **Produção continua como hoje:** tradicional = v2 do banco; torneio online = 0 XP; jogo individual = 0 XP.
> - **Para ligar são precisas três chaves:**
>   1. `POLITICA_PROVISORIA.aprovada = true` no código;
>   2. `KING_XP_PROPORCIONAL=1` no servidor;
>   3. a migration aplicada com `king_private.politica_xp.torneio_ativo = true`.
> - **Torneio com 1 humano (D2):** é outra chave, `KING_TORNEIO_UM_HUMANO=1` no servidor mais `VITE_KING_TORNEIO_UM_HUMANO=1` na web.

## 1. Política (D1, D3, D5)
XP = base da modalidade × fator da colocação final ÷ 100. O fator é comum a todas as modalidades: 1º 150, 2º 130, 3º 115, 4º 100, semifinal 80, quartas 65, 1ª fase 50 %. Cada modalidade usa só as faixas que tem.

| # | Modalidade | Base | 1º | 2º | 3º | 4º | Semifinal | Quartas | 1ª fase |
|---|---|---|---|---|---|---|---|---|---|
| 1 | Torneio 32 · 2+ humanos | 320 | **480** | 416 | 368 | 320 | 256 | 208 | 160 |
| 2 | Torneio 16 · 2+ humanos | 280 | **420** | 364 | 322 | 280 | 224 | — | 140 |
| 3 | Torneio 32 · 1 humano | 250 | **375** | 325 | 287 | 250 | 200 | 162 | 125 |
| 4 | Torneio 16 · 1 humano | 220 | **330** | 286 | 253 | 220 | 176 | — | 110 |
| 5 | Tradicional · 2+ humanos (v2) | 100 | **150** | 130 | 115 | 100 | — | — | — |
| 6 | Jogo individual (D5: **desativado**) | 50 | (75) | (65) | (57) | (50) | — | — | — |

- **Tradicional:** é a v2 exata (base 100 × fator = bruto da v2). Rei −60 e ÷4 a partir da 7ª partida do dia continuam só nela.
- **Individual:** fica em 0 enquanto `individualValidado = false`, porque o resultado é calculado no aparelho. Para ligar, o jogo individual precisa rodar no servidor; isso está registrado como pendência e não foi inventado.
- **Ordem:** provada em toda colocação, com XP cheio e com XP reduzido, inclusive para o individual "como se validado" (`violacoesDaOrdem`).
- **Por que não somar mesas:** somando, o campeão de 32 com 1 humano (4 mesas) passaria o de 16 com 2 humanos (3 mesas).

## 2. Elegibilidade (D4) e anti-farm
- **Participação por mesa:** a sala da mesa a decide com a mesma regra da v2 — o dono do assento conectado no fim e ≥ 60% das próprias jogadas.
  - Jogada automática (assistência, prazo) não conta; reconexão legítima conta.
  - A participação é gravada por assento no arquivo do torneio e sobrevive a reinício. Participação malformada some e vira "não participou", sem condenar o torneio.
- **Elegível:** última mesa jogada de verdade e ≥ 50% das mesas em que foi escalado. Sem participação informada = não participou (padrão seguro).
- **Só fim oficial coerente:** torneio encerrado e 1º da final = campeão. Interrompido, expirado ou incoerente não gera crédito.
- **Anti-farm:** com 1 humano, 2 torneios cheios por dia (Brasília); com 2+, 3; depois ÷4. Teto de 500 por torneio. O limite atual de 3 criações por conta a cada 10 min continua.
- **Idempotência:**
  - no banco: uma linha por torneio (chave primária) e um lançamento por (torneio, conta) (índice único);
  - no servidor: um outbox por torneio (um arquivo por id), reenviado no boot e ao reabrir um torneio encerrado depois de reinício.

## 3. Integração no servidor (feita, desligada)
| Peça | Estado |
|---|---|
| Participação por assento (KingRoom → coordenador → arquivo) | feito e testado (sala real e coordenador) |
| Crédito no fim oficial (`TorneioRoom#creditarSeLigado`) | feito; só com `politicaAtiva()` |
| Recuperação: reabrir torneio encerrado → reenvia o crédito | feito (idempotente no banco) |
| Trilho próprio no serviço de progresso (outbox `torneios/`, mesmas tentativas e disjuntor) | feito e testado (banco falso) |
| Porta `creditarTorneio` no repositório (`creditar_torneio_v1`) | feita; a função **não existe** no banco ainda |
| D2: 1 humano (servidor + lobby web) | feito, atrás das flags, desligado |

## 4. Migration (`migration-proposta.sql`) — NÃO aplicada, NÃO executada
- **Conteúdo:**
  - tabelas `king_private.politica_xp` (chave, padrão FALSE) e `king_private.torneios`;
  - `xp_eventos` ganha `torneio_id`, o motivo `torneio_concluido` e o teto de 500 só para ele. O teto de 150 da v2 fica igual;
  - `xp_do_torneio_v1` (a mesma conta do TS) e `creditar_torneio_v1` (security definer, `FOR UPDATE` em progresso, conta excluída pulada, anti-farm contado no banco);
  - `king_server` só EXECUTE; rollback e desligamento documentados.
- **Teste:** não há Postgres no ambiente nem na CI. Só a igualdade textual SQL = TS está testada.
- **Antes de aplicar:** testar num Postgres DESCARTÁVEL — aplicar, creditar, recreditar, duas chamadas concorrentes, conta excluída e rollback.

## 5. Ainda bloqueado
- **Ligar a política:** aprovação dos valores, migration testada e aplicada, e as três chaves.
- **Jogo individual com XP:** exige o jogo individual rodar no servidor (arquitetura nova).
- **Ligar 1 humano:** decisão de publicação. As flags existem e estão desligadas.
