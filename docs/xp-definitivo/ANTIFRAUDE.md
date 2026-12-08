# KING — XP regra 3: política antifraude final (fechamento, 08/12/2026)

Branch `feat/xpf-credito` (base `9f53822`). **Nada foi aplicado fora do Postgres local descartável.** Sem produção, sem flag, sem deploy.

- Banco: `supabase/migrations/20261208120000_xp_fechamento.sql` (+ `supabase/rollback/20261208120000_xp_fechamento_rollback.sql`).
- Testes: `npm run test:xp-fechamento-sql` e `npm run test:xp-fechamento-sql:contraprovas` (`scripts/testar-xp-fechamento-sql.mjs`).
- Simulação: `node scripts/simular-xp.mjs --fechamento` → `docs/xp-definitivo/simulacao-fechamento.txt`.

Legenda: **CONFIRMADO** = executado e verificado nesta rodada; **INFERÊNCIA** = dedução sem execução; **NÃO VERIFICADO** = não foi possível conferir.

## 1. Quem decide o quê

| Decisão | Onde | Observação |
|---|---|---|
| Fatos da partida/mesa (posição, pontos, mãos, participação) | Servidor (estado autoritativo) | O cliente nunca informa XP nem fatos |
| Composição do XP | Motor (`calcularXp`, `CONFIG_XP_ATIVA`) no servidor | O banco **recalcula** e recusa o que não bate (§3) |
| Sobreposição, redução diária, idempotência, lápide | Banco (`king_private.creditar_v3`), com a linha de progresso travada | Única porta de escrita, `EXECUTE` só do `king_server` |
| Leitura | Cada conta lê só a própria composição (RLS) | Ninguém escreve direto em tabela |

## 2. Redução diária HARMONIZADA

Um único contador por conta e por dia de São Paulo, de **entradas com XP**:

- cada partida avulsa conta 1, no dia em que terminou: tradicional online (regras 1, 2 e 3; os eventos legados `partida_concluida` entram) e `individual_v3`;
- cada **torneio** (online ou individual, 16 ou 32) conta 1, no dia da sua **primeira mesa com XP**;
- da **7ª entrada** do dia em diante: total ÷ 4 (redução = `total − total/4`, a mesma conta de hoje);
- uma mesa de torneio já iniciado **herda** a situação da primeira mesa com XP daquele torneio (cheia ou reduzida), mesmo que termine no dia seguinte, e não gasta entrada nenhuma;
- **nunca retroativo**: nada já gravado é recalculado. A ordem é a de chegada ao banco (um lançamento atrasado que chega como 8º é reduzido, mesmo que tenha terminado antes — como na regra 2).

Consequências (CONFIRMADO pelos testes F08–F12):
- alternar modalidades não contorna o limite;
- quem começou um torneio antes do limite o termina cheio; quem começou depois o termina reduzido (concluir nunca piora);
- "entrar na 1ª mesa e sair" repetido gasta uma entrada por torneio.

A porta antiga `creditar_partida_v2` (regra 2, a que está no ar) **não mudou**: continua contando só partidas. Enquanto a regra 3 estiver desligada, não existem entradas de torneio/individual para ela enxergar (salvo pendências do outbox v3). INFERÊNCIA.

### Números da simulação (XP/dia médio; economia oficial; tempo ESTIMADO, XP MEDIDO)

Fonte: `docs/xp-definitivo/simulacao-fechamento.txt` (semente 20261207, 365 dias por célula, mesmas sementes nas três políticas; duas execuções seguidas deram arquivo idêntico, sha256 `97a60f06…`). P0 = a 20261207 (só a tradicional online conta e é reduzida); P1 = cada partida e cada mesa contam 1; **P2 = este fechamento**.

| Estratégia | 1 h | 2 h | 4 h (P0 → P2) | 8 h (P0 → P1 → P2) |
|---|---|---|---|---|
| Só tradicional online | 249 | 497 | 838 → 838 | 1.147 → 1.147 → 1.147 |
| Só torneio online 32 completo | 284 | 595 | 1.370 → 1.348 | 2.728 → 1.351 → **1.967** |
| Só torneio online 16 completo | 281 | 582 | 1.346 → 1.320 | 2.726 → 1.345 → **1.877** |
| 1ª mesa e sair, online 32 | 279 | 553 | 1.234 → 922 | 2.479 → 1.236 → **1.236** |
| 1ª mesa e sair, online 16 | 265 | 526 | 1.188 → 888 | 2.361 → 1.176 → **1.176** |
| Alternando (trad. online → torneio online 16 → individual → torneio indiv. 32) | 257 | 569 | 1.248 → 1.073 | 2.512 → 1.123 → **1.366** |
| Individual: só tradicional individual | 251 | 499 → 404 | 999 → 528 | 1.997 → 770 → **770** |
| Individual: só torneio individual 32 completo | 320 | 658 → 654 | 1.327 → 1.044 | 2.653 → 1.019 → **1.350** |

Leitura:
- Até 2 h/dia quase ninguém chega à 7ª entrada: as três políticas dão o mesmo (a exceção é a individual de 15 min, que faz 8 partidas em 2 h).
- **P0 deixava o torneio e a individual sem limite**: com 8 h, o torneio online 32 rendia 2,4× a tradicional online (2.728 × 1.147), e "1ª mesa e sair" rendia 2,2×. Sob P2 as duas caem para 1.967 e 1.236.
- **P2 × P1:** a "1ª mesa e sair" fica igual nas duas; quem joga o torneio completo é tratado melhor em P2 (1.967 × 1.351 com 8 h), porque concluir nunca piora.
- **"1ª mesa e sair" nunca rende mais que o torneio completo sob P2**: 0 de 8 células (online 32 e 16 × 1, 2, 4 e 8 h). Com 8 h a diferença é de +731 (32) e +701 (16) para o completo.
- **Hierarquia por partida/mesa equivalente** (mesma posição e mesmos pontos, −5000..5000): online32 > online16 > tradicional online > individual32 > individual16 > tradicional individual em **40.004 de 40.004** combinações da fase inicial; e online32 > online16 > individual32 > individual16 em **80.008 de 80.008** combinações de semifinal e final. Nenhuma falha.
- **Por hora, a ordem não é a mesma** (ver riscos): a mesa individual dura 15 min contra 25 min da tradicional online, então o torneio individual 32 completo rende mais por dia que a tradicional online (1.350 × 1.147 com 8 h; 320 × 299 XP/h com 1 h).

## 3. Recálculo no banco e teto real

- `king_private.economia_xp` (+ `economia_xp_bases`, `economia_xp_fatores`) guarda a economia oficial **versionada**; a versão 1 = `CONFIG_XP_ATIVA` (110/105/100/60/55/50; fClass 1,50/1,30/1,15/1,00; fDes 1 + 0,20 × clamp(pontos/650); fFase 1,00/1,15/1,30/1,50). Versão registrada é imutável (gatilho, 55000).
- `creditar_v3` recalcula a composição de cada humano que participou com a versão **vigente** e recusa:
  - `22023` — composição adulterada (+1 XP, posição, pontos, modalidade ou fase trocados, 1000 forjado, zero para quem participou);
  - `KXE01` — composição de uma versão **anterior** da economia: o servidor ainda calcula com a economia antiga. Falha **fechada**: nada é gravado e o lançamento fica no outbox até o servidor ser atualizado (ou a vigente voltar);
  - `KXE02` — o banco não tem economia vigente completa (defeito de operação).
- Igualdade com o motor: CONFIRMADO em **todas** as 640.064 combinações (16 modalidade×fase × 4 posições × pontos −5000..5000), contra uma tabela gerada pelo próprio motor JS (F01).
  - Achado desta rodada: a primeira versão em SQL (`floor(c1 × (1 + 0,2 × pontos/650) + 0,5)`) divergia em **24** combinações — 650 = 2·5²·13, o quociente decimal não termina e, na meia-unidade exata, o arredondamento do `numeric` caía do lado errado. A versão final usa só produtos exatos e uma divisão inteira exata; a contraprova volta a fórmula ingênua e o F01 reprova.
- Teto por lançamento = o máximo da economia para a modalidade/fase (CONFIRMADO, F06):

| Modalidade | inicial | quartas | semifinal | final |
|---|---|---|---|---|
| torneio online 32 | 198 | 228 | 257 | **297** |
| torneio online 16 | 190 | — | 247 | 285 |
| tradicional online | 180 | — | — | — |
| torneio individual 32 | 108 | 124 | 140 | 162 |
| torneio individual 16 | 100 | — | 130 | 150 |
| tradicional individual | 90 | — | — | — |

  Antes do fechamento, a credencial `king_server` podia lançar até **1000** por lançamento em qualquer modalidade; agora, no máximo **297** (e só com os fatos que geram exatamente esse valor).

### Mudar a economia (procedimento)
1. Registrar a versão nova (inserir em `economia_xp`, `economia_xp_bases` e `economia_xp_fatores`), sem vigência.
2. Publicar o servidor que calcula com a nova `CONFIG_XP_ATIVA`.
3. Na mesma transação: `vigente = false` na antiga, `vigente = true` na nova.
4. Lançamentos calculados com a antiga e entregues depois do passo 3 recebem `KXE01` e ficam no outbox; o servidor precisa recalcular essas pendências (F2) ou o operador decide.

## 4. Privilégios do `king_server`

Inventário MEDIDO no banco local com a cadeia inteira de migrations do repositório e os privilégios padrão hostis do Supabase (teste F02). Produção: **NÃO VERIFICADO** (pode haver objetos do painel que o repositório não tem; a conferência da migration aborta se encontrar função SECURITY DEFINER inesperada).

| | Antes do fechamento | Depois |
|---|---|---|
| Atributos | LOGIN, NOINHERIT, sem SUPERUSER/CREATEROLE/CREATEDB/BYPASSRLS, membro de nenhum papel | iguais |
| Esquemas com USAGE | `king_private`, `public` | iguais |
| Privilégio em tabela/sequência | nenhum | nenhum |
| EXECUTE (SECURITY DEFINER) | `creditar_partida` (v1), `creditar_partida_v2`, `creditar_v3`, `creditar_torneio_v1`*, `registrar_placares`, `expurgar_lapides`, `cosmeticos_da_sala`, `cosmeticos_dos_assentos`, `toalhas_do_anfitriao`, `avatares_do_jogador` | **sem** `creditar_torneio_v1` e `cosmeticos_da_sala` |
| EXECUTE em funções de gatilho (`public.criar_player()`, `public.tocar_updated_at()`, herdado de PUBLIC) | sim | sim — inofensivo: o Postgres não deixa chamar função de gatilho diretamente |

\* só onde a 20261124120000_xp_torneio estiver aplicada (e lá ela ainda recusa com a chave `politica_xp.torneio_ativo = false`).

**Por que cada um fica:**
- `creditar_partida_v2`: a porta da regra 2, a que o servidor no ar (80ef5e6) usa.
- `creditar_partida` (v1): o 80ef5e6 cai nela se a v2 faltar (42883) e para pendências antigas do outbox sem o fato do K♥. Revogar pode deixar uma pendência legítima sem porta, e não dá para provar daqui que o outbox de produção está vazio. Fica (o XP dela é calculado no banco, teto 150).
- `creditar_v3`: a porta da regra 3 (agora com recálculo).
- `registrar_placares`, `expurgar_lapides`, `cosmeticos_dos_assentos`, `toalhas_do_anfitriao`: chamadas pelo 80ef5e6 (`apps/server/src/progresso/repositorio.ts`, `cosmeticos.ts`).
- `avatares_do_jogador`: chamada pelo servidor desta base (9f53822); só leitura.

**Por que cada um sai** (conferido com `git grep` no 80ef5e6 e no 9f53822):
- `cosmeticos_da_sala`: substituída por `cosmeticos_dos_assentos` em 20261119120000; nenhum dos dois servidores a chama (só aparece em comentário).
- `creditar_torneio_v1`: o 80ef5e6 não a referencia; o 9f53822 só a chamaria com `KING_XP_PROPORCIONAL=1` e a regra 3 desligada, e o banco ainda exige a chave `torneio_ativo`. Com a regra 3, era uma segunda porta para creditar o MESMO torneio (dupla contagem possível com uma credencial vazada).

A migration termina com uma conferência que **reprova o arquivo inteiro** se o `king_server` tiver privilégio de tabela em `public`/`king_private`, for membro do dono, ou executar função SECURITY DEFINER (que não seja de gatilho) fora da lista acima. O rollback devolve exatamente os dois EXECUTE (CONFIRMADO, F17/F18).

## 5. Participação, bots, ausências, duplicidade e cliente

- **Participação (servidor):** humano efetivo = conectado no encerramento **e** com pelo menos 60% das próprias jogadas (`jogadasProprias × 5 ≥ jogadasTotais × 3`, `apps/server/src/progresso/resultado.ts`). Quem não participou recebe composição zerada; o banco recusa XP para `participou = false`.
- **Bots:** nunca recebem XP. O servidor só manda humanos com conta; o banco recusa `player_id` que não seja UUID e exige a contagem humanos + bots = 4 (individual: exatamente 1 + 3).
- **Ausências:** a ausência é preenchida por bot no assento; a participação abaixo de 60% zera aquela partida/mesa. Mesa incompleta (menos de 10 mãos) não gera lançamento (trava do servidor).
- **Duplicidade:**
  - a mesma chave de lançamento entra uma vez (reenvio, outbox, reconexão devolvem o gravado; CONFIRMADO F03, F04, F15);
  - a chave nunca muda de natureza (id de individual reusado como partida online, ou o contrário = `22023`);
  - um torneio é de uma modalidade só (online × individual, 16 × 32 = `22023`);
  - jogador repetido no mesmo lançamento = `22023`;
  - no torneio, cada conta é creditada em UMA mesa por fase; outra mesa da mesma fase para a mesma conta = `22023`, nada gravado (CONFIRMADO F20);
  - sobreposição: partida avulsa que se sobrepõe a outra partida avulsa creditada da mesma conta rende 0, nos dois sentidos (online × individual; CONFIRMADO F13). Mesa de torneio não entra na sobreposição (decisão herdada).
- **Manipulação pelo cliente:** o cliente não tem `EXECUTE` em nenhuma porta de escrita nem privilégio de escrita em tabela de XP (CONFIRMADO F02 e T05 da regra 3). O individual só credita a conta quando o **servidor** conduz a partida (1 humano + 3 bots); o progresso local do aparelho fica fora da conta.

## 6. Riscos residuais

| Risco | Impacto | Evidência | Mitigação | Situação |
|---|---|---|---|---|
| Credencial `king_server` vazada | Ainda pode inventar FATOS (posição 1, +650 pontos, fase final) para qualquer conta, em torneios novos sem limite de quantidade: 6 torneios cheios por dia (até 980 XP cada no online 32) e os seguintes ÷4 (até 244: 49 + 57 + 64 + 74) | Recálculo só garante que a composição é a da economia para os fatos declarados | Teto caiu de 1000 para 297 por lançamento; uma mesa por fase por conta (F20); torneio de uma modalidade só. Possível próximo passo: teto diário absoluto por conta e plausibilidade de horários (duração mínima da mesa, mesas do mesmo torneio sem sobreposição) — **não implementado**, exige decisão | Aberto (reduzido) |
| Torneio "pendurado" | Um torneio iniciado cheio herda "cheio" por tempo indeterminado: com credencial vazada, mesas podem ser lançadas dias depois sem gastar entrada | F09 prova a herança entre dias | Limitado a 1 mesa por conta em cada fase (F20): no máximo 4 mesas por torneio de 32 | Aberto (só com forja) |
| Por hora, individual 32 > tradicional online | Torneio individual 32 completo rende 320 XP/h contra 299 da tradicional online (1 h/dia) e 1.350 × 1.147 XP/dia com 8 h | simulacao-fechamento.txt (i.1) | Hierarquia por partida/mesa equivalente está garantida (i.3); por hora depende do tempo ESTIMADO (sem telemetria) | Decisão do titular (bases/tempos) |
| Contas múltiplas (sybil) | Cada conta tem o próprio contador: duas contas da mesma pessoa jogando juntas dobram o XP diário | Fora do alcance do banco | Exige vínculo de identidade/aparelho — fora do escopo | Aberto |
| Conluio na mesa online | O fDes limita o ganho a +20% sobre a mesma posição | SIMULACAO.md §7 | Saturação em ±650 pontos | Aceito |
| Ordem de chegada decide a 7ª | Um lançamento atrasado no outbox pode ser o reduzido no lugar de outro do mesmo dia | F12 | Igual à regra 2; nunca retroativo | Aceito |
| Mudança de economia | Lançamentos calculados com a economia antiga ficam presos no outbox (KXE01) | F07 | Procedimento §3; o servidor precisa recalcular pendências (F2) | Aberto (operacional) |
| Regra 2 (no ar) não enxerga torneio/individual | Com a regra 3 desligada, pendências v3 do outbox não entram na contagem da v2 | F11 prova a v2 intocada | Ligar a regra 3 encerra a v2 para a tradicional | Aceito |
| Tempo ESTIMADO | Todas as contas por hora/dia dependem das durações documentadas, sem telemetria | SIMULACAO.md §9 | Medir em homologação | NÃO VERIFICADO |
| Produção diferente do repositório | Privilégios/objetos criados pelo painel não estão no inventário | F02 é local | A conferência da migration aborta com privilégio SECURITY DEFINER inesperado | NÃO VERIFICADO |
