# XP dos torneios: plano de implantação (29/11/2026, revisto em 30/11/2026)

> **Nada foi aplicado, ativado ou publicado.** Cada 🔒 exige uma autorização própria do titular.
> **Pré-requisito:** estabilização da 0.2.6 encerrada (`PUBLICACAO-0.2.6.md`, seção 5).
> **Bases aprovadas em 24/11/2026:** 320 / 280 / 250 / 220 / 100 / 50. **Ativação: NÃO autorizada.**
> As regras de abandono, humanos efetivos e fraude estão em `FRAUDE-E-ABANDONO.md`.
> Durante a contingência, a publicação usa o pacote local e o backup. Não usa GitHub nem a CI.

## 1. O que entra
| Peça | Mudança |
|---|---|
| **Migration** `20261124120000_xp_torneio.sql` | É a do PR #20, **revista antes de ser aplicada**. O estado real do banco é **NÃO VERIFICADO**; o checkpoint 1 confirma. Ela inclui humanos efetivos, abandono, campos exatos, impressão dos fatos e reenvio divergente. Nasce **desligada** |
| **Servidor** | Integra o PR #20 à 0.2.6. Passa a guardar a participação de cada assento, envia todas as contas humanas e inclui a fila de torneios na proteção das contas excluídas. Só rende XP o torneio que **começou** com a política ligada (`xpLigado`, gravado no arquivo); só nele `TORNEIO_VOCE` leva `torneioId` (opcional, protocolo 3). Se faltar participação em alguma mesa, não há crédito. O arquivo do torneio só é apagado depois que o crédito fica guardado na fila |
| **Web** | Lê o próprio crédito e mostra o ganho, a barra, os níveis e os itens no pódio. Quem saiu antes vê **uma vez** na Home. Sem `torneioId`, não faz consulta |

## 2. Chaves
| Chave | Padrão | Efeito |
|---|---|---|
| `POLITICA_PROVISORIA.aprovada` (código) | `false` | Sem ela, o servidor nunca envia crédito nem `torneioId` |
| `KING_XP_PROPORCIONAL=1` (servidor) | ausente | 2ª chave, também necessária |
| `king_private.politica_xp.torneio_ativo` (banco) | `false` | 3ª chave. Sem ela, o banco recusa (55000), e o crédito fica na fila |
| `KING_TORNEIO_UM_HUMANO=1` (servidor) e `VITE_KING_TORNEIO_UM_HUMANO=1` (web) | ausentes | Começar com 1 humano: **decisão separada**. Só depois do passo 9 |
| XP individual (`individualValidado`) | `false` | Outra frente. **Não ligar** |

## 3. Ordem e portões
| # | Passo | GO | NO-GO / como voltar |
|---|---|---|---|
| 0 | Decisões da seção 6 (**registradas em 30/11/2026**) e estabilização encerrada | Estabilização concluída, com os 6 critérios | Parar |
| 0b 🔒 | **Primeiro, o servidor com a correção de segurança, sem XP** (`docs/DISTRIBUICAO-DO-SERVIDOR.md`), com kit próprio. Esta candidata já inclui a correção, mas **não a substitui** | No ar, validado e com 24 h sem regressão | **Sem isso, parar: nenhum passo de XP começa** |
| 1 🔒 | **Backup do banco** e `xp-torneio-checkpoint-1-antes.sql` (só leitura) | Backup confirmado e VEREDITO = true | Qualquer `false`: não aplicar |
| 2 🔒 | **Migration:** colar uma vez `xp-torneio-aplicar.sql` (uma transação). Depois, `xp-torneio-checkpoint-3-depois.sql` | `NOTICE … política DESLIGADA` e VEREDITO = true | Uma falha desfaz tudo. Depois de aplicada: `20261124120000_xp_torneio_rollback.sql` |
| 3 | Conferir uma partida **tradicional** legítima | XP, sequência e saldo corretos | Rollback do passo 2 |
| 4 🔒 | **Servidor** com XP, política **desligada** e **kit próprio para esta versão** (sem conexões por 150 s, backup e teste) | Versão certa, 4005/4003, sem erro grave e sem crédito de torneio no log | Voltar ao **servidor do passo 0b**, pelo kit novo. Os arquivos de torneio funcionam nos **dois sentidos**. **Não voltar a `f4c95f4`:** isso tiraria a correção de segurança |
| 5 🔒 | **Web** protegida (`--skip-domain`, sem depender do Git), homologação e promote | Torneio sem XP e **nenhuma** consulta de torneio; saves e partidas como antes | Seguir o plano de rollback da versão publicada |
| 6 | 24 h sem regressão | Critérios da seção 5 | Voltar o servidor ou a web |
| 7 🔒 | **Código:** `aprovada = true` em um commit próprio, seguido de novo pacote, testes e implantação. Ainda faltam duas chaves | Nenhum crédito enviado | Voltar ao servidor do passo 4 |
| 8 🔒 | **Ativar, com auditoria limpa:** primeiro `xp-torneio-ativar.sql`. Depois, `KING_XP_PROPORCIONAL=1` e reinício **sem partidas em andamento** | `torneio_ativo = true`, variável presente e sem erro no log | Desligar (seção 4) |
| 9 🔒 | **Primeiro crédito real:** torneio legítimo com 2 pessoas | Valores da tabela, um lançamento por conta, auditoria sem alerta e celebração única | Desligar (seção 4) e investigar |

**Torneios anteriores:** ligar a política **não** paga torneios que já estavam em andamento ou encerrados.

**Por que o banco liga antes do servidor no passo 8?** Se o servidor ligasse primeiro, os créditos ficariam na fila até o banco ser ligado. Isso não causa perda, mas mistura o teste com uma recuperação. Com o banco ligado e o servidor desligado, nenhum crédito é enviado.

**Compatibilidade:** a web nova com o servidor atual não mostra XP de torneio. Se a web antiga estiver aberta quando a política for ligada, o crédito entra normalmente, mas sem celebração.

## 4. Desligar e voltar
1. **Parar novos créditos na hora:** `xp-torneio-desativar.sql`. Os próximos ficam **guardados na fila do servidor**, e o XP já ganho não muda. **Religar depois processa essa fila.** Antes disso, o titular precisa decidir o que fazer com ela.
2. **Parar no servidor:** remover `KING_XP_PROPORCIONAL` e reiniciar sem partidas em andamento. Sem ela, nenhum crédito novo entra na fila. Os que já estavam **continuam sendo tentados** (no início, na reconexão e na limpeza de contas excluídas); por isso, desligar também o banco (item 1).
3. **Rollback do banco:** primeiro, voltar ou desligar o servidor.
   - **Sem créditos:** volta ao esquema anterior.
   - **Com créditos:** preserva tudo, desliga a política e impede o servidor de creditar. Para voltar depois, com autorização: corrigir a causa, rodar `xp-torneio-reativar-apos-rollback.sql`, conferir a auditoria, decidir sobre a fila e só então rodar `xp-torneio-ativar.sql`. **Rodar só o `ativar` não basta:** os créditos falham com 42501 e ficam na fila (T37).
4. **Rollback do servidor para a versão do passo 0b** (ou, só em emergência e com autorização, para `f4c95f4`, que não tem a correção de segurança): desligar a política antes. Nenhuma das duas lê a fila de torneios, então os créditos guardados ficam parados até a versão nova voltar.
   - Enquanto houver essa fila, **não deixar a versão sem XP rodando por mais de 30 dias**. Ela não protege as contas dessa fila: se a lápide de uma delas sair, o banco recusa o crédito do torneio inteiro.
   - Um torneio em andamento iniciado com **1 humano** (chave separada) não é aceito por essas versões. Antes de voltar, esperar esses torneios terminarem.
5. **Nunca** apagar XP, editar saldos nem apagar arquivos da fila manualmente.

## 5. Monitoramento depois da ativação
- **Banco:** rodar `xp-torneio-auditoria.sql` após o 1º crédito, a cada 6 h nas primeiras 24 h e 1 vez por dia durante 14 dias.
  - **Alerta = desligar e investigar:** saldo diferente do livro, crédito acima de 500, conta muito acima do limite diário ou reenvio divergente.
  - **Só medir:** categoria que dependeu de quem abandonou, dupla repetida (com 2 humanos efetivos) e torneios com participante não efetivo.
- **Fila na VPS (só leitura):** a quantidade de arquivos deve voltar a **0 em até 1 h**. Conferir também o log. O caminho abaixo vem do plano do PR #20; confirmar antes o `KING_PROGRESS_OUTBOX_DIR` real, sem exibir outros valores.
  ```
  ls /var/lib/king/progresso-outbox/torneios/*.json 2>/dev/null | wc -l
  pm2 logs king-server --lines 300 --nostream 2>/dev/null | grep -E "crédito do torneio|crédito de torneio|outbox de torneios|fila de torneios|fatos de XP incompletos|expurgo das lápides adiado" | tail -20
  ```
- **Jogo:** partida tradicional, sequência e reinícios do PM2 como antes. Também conferir relatos de XP ausente, repetido ou celebrado mais de uma vez.
- **Desligar na hora:** XP duplicado, saldo divergente, valor fora da tabela, erro repetido de crédito ou qualquer falha na partida tradicional.

## 6. Decisões do titular (registradas em 30/11/2026)
1. **Regra 4: APROVADA (opção A).** Quem abandona definitivamente recebe zero. Quem participou de verdade antes de abandonar conta para a categoria dos outros. Vamos medir; as alternativas estão em `FRAUDE-E-ABANDONO.md`, seção 3.
2. **Limite diário e participação: MANTIDOS.** Continuam as duas faixas (3 torneios cheios com 2+ humanos e 2 com 1, até 5 por dia) e os critérios de participação efetiva.
3. **Torneio interrompido: APROVADO sem XP**, inclusive para quem foi eliminado corretamente. Medir.
4. **Distribuição das cartas: correção AUTORIZADA.** Ela está pronta numa branch própria, a partir da 0.2.6 e sem XP, e também faz parte desta candidata. Deve ir ao ar **antes de qualquer XP** (passo 0b). Não enviar esta branch nem a da correção a nenhum repositório remoto antes disso.
5. **XP individual:** o servidor terá a autoridade. É uma frente separada e depende da medição do protótipo. **Não faz parte desta candidata.**

**Já definido:** a D6 fica fora da primeira ativação.

## 7. Provas (só locais)
- **PostgreSQL 17 descartável:** `npm run build:server && npm run test:xp-torneio-sql` (T01 a T38). O T38 credita torneios diferentes da mesma conta ao mesmo tempo, na fronteira do limite diário. O T33 compara o TypeScript com o banco, e o T36 compara a fórmula de níveis usada pela web.
- **Rollout:** `node scripts/montar-rollout-xp-torneio.mjs --conferir`.
- **Servidor:** `src/torneio/xpDoTorneio.test.ts`, `src/progresso/*orneio*.test.ts`, `src/progresso/politicaDeXp*.test.ts` e as salas reais em `src/rooms/torneio.test.ts` e `src/rooms/torneioRecuperacao.test.ts` (reinício, descarte e falha da fila).
- **Segurança:** os testes listados em `docs/DISTRIBUICAO-DO-SERVIDOR.md`.
- **Web e navegador:** `src/torneio/online/xpDoTorneio.test.tsx`, `src/game/saidasEContas.test.tsx` (saída antes dos 4 s, duas abas e troca de conta), `src/game/vitrineEPainel.test.tsx` (vitrine junto com o painel), `tests-xp-torneio/duasAbas.spec.ts` e `npm run build:server && npm run test:e2e:xp-torneio --workspace apps/web`.
- **Fato sintético do E2E:** ninguém joga pela interface, então o teste marca a participação antes de enviar ao banco. A participação real é testada nas salas do servidor, nos casos verdadeiro e falso: menos de 60% das jogadas, desconectado no fim, nunca entrou, caiu e voltou.

Resultados, pacote, SHA-256 e backup: `HANDOFF-XP-TORNEIOS.md`, na pasta `15-king-publicacao` da contingência.
