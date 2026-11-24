# KING — Implantação do PR #19 (mini-torneio online) e do PR #20 (XP por modalidade)

> Dois lançamentos, duas homologações, em ordem. O #20 **nunca** entra junto com o #19.
> Cada passo 🔒 exige autorização expressa do dono, para aquele passo.
>
> **Valores-base aprovados em 24/11/2026:** 320 / 280 / 250 / 220 / 100 / 50.
> **Ativação:** NÃO autorizada.

## A. PR #19 — mini-torneio online (sem XP de torneio)
Roteiro e critérios: `C:\Users\titov\Documents\king\artifacts\release\INTEGRACAO-PR16-PR19.md` e `ETAPA-F-ROTEIRO.md`.
- **Estado:** F1, F6 e F8 PASS. F7 parcial. F2–F5 pendentes (Blocos A, B e C do roteiro).
- **Publicação (G1 e G2 do documento):**
  - G1: merge do #19 com `--match-head-commit 930ba49…`;
  - G2: `VITE_KING_TORNEIO_ONLINE=1` em Production;
  - o servidor da VPS (20af147) já tem o torneio.
- **No #19, torneio dá 0 XP:** a mesa de torneio não chama o crédito.

## B. PR #20 — XP por modalidade (depois do #19 estável por ≥ 24 h)
Base do #20 = branch do #19. Depois do merge do #19, rebasear ou mesclar a main no #20 e rodar a CI de novo.

| # | Passo | Quem | Evidência / GO | Volta |
|---|---|---|---|---|
| B1 🔒 | Merge do #20 na main (tudo desligado) | dono autoriza | CI verde, incluindo o job "XP de torneio — PostgreSQL real" | revert do merge |
| B2 🔒 | Deploy do servidor do #20 na VPS (`deploy-vps.sh <sha>`) | dono | portões do script; o log NÃO mostra crédito de torneio (política desligada) | script volta sozinho |
| B3 🔒 | Banco: rodar `supabase/rollout/xp-torneio-checkpoint-1-antes.sql` | dono, SQL Editor | VEREDITO = true | — (só leitura) |
| B4 🔒 | Banco: colar `supabase/rollout/xp-torneio-aplicar.sql` (uma transação, com conferências) | dono | `NOTICE xp-torneio: aplicado e conferido (política DESLIGADA)` | `supabase/rollback/20261124120000_xp_torneio_rollback.sql` |
| B5 | Banco: `xp-torneio-checkpoint-3-depois.sql` | dono | VEREDITO = true | — |
| B6 🔒 | Código: `POLITICA_PROVISORIA.aprovada = true` (commit, CI, deploy) | dono autoriza | CI verde; ainda sem crédito (faltam 2 chaves) | revert |
| B7 🔒 | Servidor: `KING_XP_PROPORCIONAL=1` no ambiente do PM2 e restart em horário sem partidas | dono | log sem erro | tirar a variável e reiniciar |
| B8 🔒 | Banco: `xp-torneio-ativar.sql` (3ª chave) | dono | `torneio_ativo = true` | `xp-torneio-desativar.sql` (efeito imediato) |
| B9 | 1 torneio real com 2 contas e a auditoria | dono | `xp-torneio-auditoria.sql`: nenhum `alerta = true`; XP do campeão conforme a tabela | B8 ← desativar |

**Torneio com 1 humano (D2):** é decisão separada.
- Liga com `KING_TORNEIO_UM_HUMANO=1` (servidor) e `VITE_KING_TORNEIO_UM_HUMANO=1` (web).
- Só depois do B9 e com nova autorização.

## C. Monitoramento (primeiras semanas)
- **Banco, diário:** `supabase/rollout/xp-torneio-auditoria.sql` (só leitura; não mostra e-mail nem id).
- **Fila do servidor (VPS, só leitura):**
  ```
  ls /var/lib/king/progresso-outbox/torneios/*.json 2>/dev/null | wc -l
  pm2 logs king-server --lines 300 --nostream | grep -E "crédito do torneio|crédito de torneio|outbox de torneios" | tail -20
  ```
  - **GO:** 0 pendências estáveis.
  - Pendência que não cai em 1 h → olhar o log. Com a política desligada no banco, o crédito é recusado (55000) e fica na fila. Isso é esperado durante uma desativação e é reenviado sozinho no boot e na reconexão.
- **Alarmes:** saldo divergente, lançamento acima de 500, conta acima do anti-farm (ver a auditoria).

## D. Desligar e voltar
- **Emergência (reversível, nada se perde):** `xp-torneio-desativar.sql`. O próximo crédito é recusado; o XP já ganho fica.
- **Rollback (`supabase/rollback/20261124120000_xp_torneio_rollback.sql`):**
  - sem nenhum crédito de torneio → volta ao esquema exato da v2;
  - com créditos → **nada é apagado** (XP legítimo): desliga e revoga a porta do servidor.
  - Rodar duas vezes é inofensivo.
- **Servidor:** tirar `KING_XP_PROPORCIONAL` (ou `aprovada=false`) → nenhum crédito sai. Pendências ficam no disco, inofensivas.

## E. Provas (PostgreSQL 17 real, descartável — `npm run test:xp-torneio-sql`, também na CI)
- **T01–T19:** migração, v2 intacta, fail-safe, ordem, anti-farm por dia de Brasília, concorrência, permissões, RLS, conta excluída ou inexistente, a porta do servidor.
- **T20–T24 (o pacote):**
  - checkpoint 1 GO no banco de hoje e NO-GO com o torneio já aplicado;
  - aplicar por papel sem superusuário, com as conferências, e o checkpoint 3 GO;
  - colar duas vezes é recusado sem estrago;
  - ativar e desativar;
  - a auditoria detecta divergência plantada;
  - o rollback é inofensivo no banco de hoje e não perde XP com créditos.

## F. XP do jogo individual — plano técnico (DESATIVADO até validação pelo servidor)
Hoje o jogo individual roda **no aparelho**: o servidor não vê as jogadas, então não há resultado confiável para pagar XP. A base 50 está prevista, mas `individualValidado = false`.

Caminho seguro, em ordem:
1. **Partida individual no servidor:** uma KingRoom "solo" (1 humano + 3 bots, do mesmo motor). Sem novo motor: a KingRoom já aceita bots, e a mesa de torneio com 1 humano já roda assim.
   - O cliente só manda jogadas; o servidor decide resultado, participação (≥ 60% das próprias jogadas) e fim.
2. **Conta obrigatória:** só identidade permanente (Supabase), como na tradicional.
3. **Crédito:** reaproveitar a v2 com `humanos = 1`. Isso exige migration: hoje `partidas` só aceita 2–4 humanos.
   - Alternativa: uma porta própria `creditar_individual_v1` com motivo `individual_concluido` e teto de 75.
   - Mesmos princípios: o banco calcula, idempotência por partida, anti-farm diário (÷4).
4. **Anti-farm específico:**
   - limite diário menor que a tradicional;
   - duração mínima da partida;
   - rejeitar partidas abortadas ou com abandono.
5. **Ligar:**
   - `individualValidado = true` só depois de 1–4 provadas em PostgreSQL real e em sala real;
   - a ordem 5 > 6 já é garantida por `violacoesDaOrdem()` (individual com base 50 < tradicional com base 100).
6. **Custo:** carga no servidor (uma sala por partida individual), a medir antes, na VPS.

Até lá: o jogo individual continua 100% local e com zero XP. É o que vale hoje.

## G. Decisão pendente D6 — XP de torneio e a SEQUÊNCIA diária
- **Hoje:** a sequência (dias seguidos jogando online) só conta lançamentos com motivo `partida_concluida`. O XP de torneio entra com `torneio_concluido`, então **não mantém a sequência**.
- **O que isso garante:** é seguro e coerente com o discriminador atual (teste S19 de `scripts/testar-progresso-sql.mjs`, revisado no S18).
- **Se o dono quiser que torneio conte para a sequência:** é uma mudança da migration da sequência, com teste próprio, numa rodada separada. Não fazer junto com a ativação.
