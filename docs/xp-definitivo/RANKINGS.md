# KING — Rankings de XP (07/12/2026)

Branch `feat/xp-ranking`. **Nada foi aplicado em produção.** A migration só rodou em Postgres descartável local.

## O que existe
- **Banco:** `supabase/migrations/20261207130000_rankings.sql`
  - Rollback: `supabase/rollback/20261207130000_rankings_rollback.sql`
  - `public.ranking_xp(periodo, limite)`: RPC só de leitura, `SECURITY DEFINER`, `search_path` vazio, `STABLE`. EXECUTE só para `authenticated`; anon, service_role e o servidor do jogo não executam.
  - Chama `king_private.ranking_xp_em(periodo, limite, eu, agora)`, que recebe o relógio como argumento para a virada de semana e de mês poder ser testada. Só o dono executa essa função.
- **Tela:** `apps/web/src/ui/Ranking.tsx` + `ranking.css`, aberta pelo atalho **🏅 Ranking** da Home.
  - O atalho só aparece quando a publicação tem identidade.
  - Abas **Semanal / Mensal / Histórico**, no grupo "XP" (progressão).
  - Aba **Meus recordes**, no grupo "Pontos" (competitivo): é o mesmo conteúdo da tela 🏆 (`ConteudoDosRecordes`), com o Top 3 "neste aparelho".
- **Cliente:** `apps/web/src/auth/ranking.ts` só lê a RPC.
  - Valida a forma da resposta. Qualquer UUID na resposta torna o ranking indisponível.
  - Estados possíveis: `ok`, `sem-conta` e `indisponivel`.

## Regras
| Período | Base | Janela |
|---|---|---|
| semanal | soma de `xp_eventos.xp_delta` | segunda 00:00 → segunda seguinte 00:00, America/Sao_Paulo |
| mensal | soma de `xp_eventos.xp_delta` | dia 1 00:00 → dia 1 do mês seguinte 00:00, America/Sao_Paulo |
| historico | `progresso.xp_total` | todo o tempo |

- **Data de referência:** a do **lançamento** (`criado_em`, relógio do banco), não a do fim da partida. Um crédito que o outbox entrega depois da virada conta no período em que entrou.
- **Quem entra:** só quem tem XP maior que zero no período. Conta sem eventos fica fora do topo, mas recebe o próprio bloco com posição nula e XP 0.
- **Nível:** sempre o do XP **total**, calculado por `public.nivel_de` (a curva oficial).
- **Renovação:** a virada do período é só um filtro de data. Nada é zerado: XP, nível e itens ficam como estão.
- **Limite:** padrão de 50 linhas e máximo de 100. Pedidos acima de 100 são cortados em 100. Limite menor que 1, nulo ou período inválido dão erro `22023`.
- **Bloco do próprio jogador:** posição, XP, `faltam` (XP para passar quem está logo acima) e `no_topo`.

## Desempate (determinístico)
1. XP do período, do maior para o menor.
2. Quem chegou ao valor **primeiro**: o instante do último lançamento positivo que compôs o valor. No histórico, conta o ledger inteiro; sem lançamento, vale `progresso.atualizado_em`.
3. `player_id`, usado só para ordenar e nunca devolvido.

Consequência: com XP igual, fica à frente quem chegou antes. Por isso `faltam` = XP de quem está acima − o seu + 1.

## Privacidade
- **Saída:** só `posicao`, `nome`, `avatar`, `nivel` e `xp`, mais o envelope (`periodo`, `inicio`, `fim`, `limite`, `total`, `eu`). Nunca e-mail, `player_id`, UUID ou outro identificador.
- **Avatar:** só aparece se for do catálogo **e** já estiver liberado pelo nível da conta. Caso contrário, vem nulo.
- **Contas excluídas:** a conta excluída some com o `players` (cascata). A conta com lápide (`king_private.contas_excluidas`) também fica fora.
- **Leitura de `players`:** a função roda como `king_progress_owner`. Esse papel ganhou `SELECT` só em `players(id, display_name, avatar_id)` e uma política de leitura só para ele. O RLS do aparelho não mudou: cada conta continua lendo só o próprio perfil.

## Pendências e decisões
- **NOME PÚBLICO (08/12/2026): opção (a) implementada, opt-in.** Na tela Ranking, "Mostrar seu nome no ranking" abre um
  formulário (fechado por padrão) que grava `players.display_name`/`avatar_id` da PRÓPRIA conta pela política existente
  "cada um atualiza o próprio perfil" (`apps/web/src/auth/perfilDoRanking.ts`). "Não mostrar meu nome" volta a NULL.
  - Quem não optou continua **"Jogador"** com avatar neutro. O apelido da sala NÃO é copiado.
  - Migration `20261207140000_perfil_do_ranking` (rollback em `supabase/rollback/`): gatilho em `players` que apara o nome,
    exige **2 a 14 caracteres** (14 é o limite que já existia no apelido, no CHECK de `players` e no leitor do ranking;
    20 faria o leitor recusar a resposta inteira), recusa caracteres de controle e invisíveis (erro 22023) e anula o avatar
    fora do catálogo ou acima do nível da conta.
  - Testes: `npm run test:perfil-ranking-sql` (8 testes + 6 mutações) e `perfilDoRanking.test.ts`/`ranking.test.tsx` na web.
  - Ordem de implantação: migration → web. Sem a migration, a escrita passa pelo RLS só com o CHECK antigo (1 a 14) e a validação da web: implantar a migration ANTES da web.
- **Integridade:** a semente de 32 bits do `KingRoom` (CONTRATO §1) ainda permite prever as mãos. Enquanto ela não for trocada, o ranking é de XP **lançado pelo servidor**, mas não é prova de jogo limpo.
- **Evolução de posição:** resolvida na v2 (08/12/2026) SEM tabela de snapshot — o ledger só cresce e tem `id` sequencial, então o ranking de qualquer ponto da fila é refeito exatamente. Ver "v2" abaixo.
- **Desempenho:** o ranking é calculado a cada chamada, com um índice novo em `xp_eventos(criado_em)`. Se a base crescer, avaliar visão materializada ou cache.
- **Ordem de implantação:** migration → web.
  - Sem a migration, a tela mostra "Ranking indisponível agora" e "Meus recordes" continua funcionando.
  - Rollback: primeiro a web, depois o arquivo de rollback.
  - Dependências: `progresso`, `credito_com_conta_excluida` e `avatares` (que usa `king_private.nivel_do_avatar`).

## Como testar
- **Banco:** `npm run test:rankings-sql`, ou `node scripts/testar-rankings-sql.mjs --provas` para incluir as mutações.
  - Roda em Postgres 17 embutido descartável, com todas as migrations de produção anteriores.
  - Resultado: 13 testes e 11 mutações (contraprovas).
- **Web:** `npx vitest run src/auth/ranking.test.ts src/ui/ranking.test.tsx`.
- **Tela:** `npm run test:e2e:ranking` (workspace `apps/web`).
  - Usa o build `.env.e2e-ranking`, com Supabase fictício e a rede interceptada.
  - Capturas: `KING_SHOTS=…/docs/xp-definitivo/evidencias-ranking`.
- **Demonstração:** só em build com `VITE_KING_DEMO_XP=1`, abrindo `?demo-ranking`. Aparece a faixa "DEMONSTRAÇÃO" e nada é pedido ao banco.

## v2 (08/12/2026) — evolução real, recordes por modalidade, ranking neste aparelho

Branch `feat/xpf-ranking` (frente F3 da rodada "fechamento definitivo do XP"). **Nada aplicado em produção.** A migration
só rodou em Postgres 17 descartável local. Não edita a v1: ela continua no ar e igual (teste E11).

### Banco: `supabase/migrations/20261208130000_rankings_v2.sql`
- Rollback: `supabase/rollback/20261208130000_rankings_v2_rollback.sql` (só as sete funções; XP, ledger, composição e a v1 intactos).
- `public.ranking_xp_v2(periodo, limite)` (EXECUTE só `authenticated`): devolve **exatamente** a resposta da v1, mais no bloco `eu`:
  - `evolucao` = `{ antes, agora, subiu }` ou `null`;
  - `recordes` = `[{ modalidade, lancamentos, melhor_xp, xp, melhor_posicao }]` do período, só da própria conta.
- `public.evolucao_do_lancamento(lancamento)` (EXECUTE só `authenticated`): `{ semanal, mensal, historico }`, cada um `{ antes, depois }`,
  para UM crédito da própria conta (`xp_eventos.id`). Lançamento de outra conta, com XP 0 ou inexistente: `null`.
- Internas (só o dono `king_progress_owner`): `janela_do_ranking`, `posicao_no_corte`, `recordes_xp_em`, `ranking_xp_v2_em`, `evolucao_do_lancamento_em`.
  Todas `SECURITY DEFINER`, `search_path` vazio, `STABLE`.

### O que "evolução" significa (nada é estimado)
- O ledger (`public.xp_eventos`) só cresce e cada lançamento tem `id` sequencial (a ordem de confirmação). O **retrato** "antes do
  lançamento N" usa só os lançamentos com `id < N` de TODAS as contas; "logo depois de N", `id ≤ N`. Mesma ordem, desempate e filtros da v1
  (XP > 0, conta viva sem lápide). Prova: o retrato sem corte é idêntico à v1 para todas as contas e períodos (teste E4).
- **Tela Ranking (`eu.evolucao`)**: `antes` = sua posição no retrato imediatamente ANTERIOR ao seu **último crédito positivo do período**
  consultado; `agora` = sua posição atual; `subiu = antes − agora`. Positivo = subiu; **negativo = caiu** (outros pontuaram depois do seu
  último crédito); 0 = manteve. `antes` nulo = você entrou no ranking com esse crédito (sem base: a tela mostra "—"). Sem XP no período,
  ou banco só com a v1: "—".
- **Tela de recompensa (`evolucao_do_lancamento`)**: posição antes (`id < N`) e logo depois (`id ≤ N`) DESTE crédito, no período (semana /
  mês de São Paulo, histórico) em que ele foi lançado. É o efeito exato daquele crédito e **não muda** se outros jogarem depois (E5). A tela
  mostra o semanal: "6º → 4º ↑2", "entrou em 9º" ou "manteve 3º" (um crédito positivo nunca derruba a própria posição).
- Histórico: o XP no retrato é `xp_total − (lançamentos posteriores ao corte)` (o mesmo agregado da v1); o desempate "quem chegou primeiro"
  usa só lançamentos anteriores ao corte.
- Elegibilidade é a de HOJE nos dois retratos: conta excluída ou com lápide não "volta" ao passado.

### Recordes por modalidade (conta)
- Fonte: `public.xp_composicao_v3` (gravada só por `creditar_v3`, junto com o ledger), **só as linhas da própria conta**, no período do
  lançamento (`xp_eventos.criado_em`). Por modalidade: partidas/mesas creditadas, melhor XP num lançamento, XP somado, melhor colocação.
- Créditos das regras 1/2 (sem composição) entram no XP do ranking, mas não nos recordes por modalidade.

### Só resultados legítimos
- O ranking soma `public.xp_eventos`, que só o servidor escreve (CHECK de motivo + grants; o aparelho recebe 42501 ao tentar — E7).
- Entram, sem mudar nada aqui, os motivos da F1: `individual_v3` e `mesa_torneio_v3` de mini-torneio INDIVIDUAL (a soma não filtra motivo).
  Provado com um **calço** dos CHECKs da F1 (a migração real `20261208120000` não estava neste worktree); com
  `KING_F1_MIGRACAO=<caminho>` o teste aplica a migração real da F1 no lugar do calço.
- **XP local nunca entra**: não há caminho do aparelho para o ledger; um motivo inventado é recusado pelo CHECK (23514).
- Mudar de período não reinicia nada: o histórico é `progresso.xp_total` (E8).

### Ranking NESTE APARELHO (sem servidor): `apps/web/src/game/rankingLocal.ts`
- Os SEUS melhores resultados nas partidas individuais e nos mini-torneios offline: por modalidade e por período (semanal, mensal,
  histórico; calendário de São Paulo, UTC−3). **Nenhum jogador e nenhuma posição inventados**; a tela diz "neste aparelho" e que não vai
  para a conta nem para o ranking online.
- Fonte: o XP local (`king:xplocal`, que guarda só os 50 lançamentos mais recentes). O ranking local **absorve** cada lançamento novo
  (idempotente pelo id) num registro próprio por conta/aparelho (`king:rankinglocal`): até 500 resultados detalhados + o acumulado por
  modalidade. Absorve ao abrir o Ranking e ao mostrar a recompensa local.
- Limite honesto: partidas locais anteriores a esta versão que já saíram dos 50 não têm detalhe; a tela avisa ("Partidas antigas sem
  detalhe guardado podem não aparecer aqui"). O total de XP e de partidas do histórico é sempre o completo.

### Web
- `Ranking.tsx`: abas **XP · Online / Neste aparelho** e **Pontos · Meus recordes**; seletor **Semanal / Mensal / Histórico**. Online:
  posição própria, distância ("Faltam N XP para passar o Kº"), evolução (↑N / ↓N / = / —), recordes por modalidade da conta, nome público
  opt-in e avatar autorizado (como antes). A lista e os recordes rolam juntos; a linha do jogador fica fixa no pé.
- `auth/ranking.ts`: pede `ranking_xp_v2`; só cai na v1 quando a v2 **não existe** (PGRST202/42883) — outro erro é "indisponível" sem
  pedido dobrado. Valida evolução (antes/agora/subiu fecham; `agora` = posição) e recordes (modalidade do motor); UUID derruba tudo.
- `RecompensaDaPartida.tsx`: só para crédito REAL da conta com `id` do ledger (`recompensaDaConta` agora repassa `lancamento`), pede a
  evolução daquele crédito; XP local, sem id, sem a v2 ou falha: nada aparece.
- Demonstração (só builds com `VITE_KING_DEMO_XP=1`): `?demo-ranking` mostra os três estados da evolução (semanal ↑4, mensal —,
  histórico ↓2), recordes e o ranking local de exemplo; `?demo-xp` ganhou "Evolução: subiu / entrou / manteve".

### Ordem de implantação e rollback
- Migration v2 → web. Sem a v2, a web nova funciona com a v1 ("—" na evolução, sem recordes, recompensa sem linha de ranking).
- Rollback: web primeiro, depois `supabase/rollback/20261208130000_rankings_v2_rollback.sql`.
- Desempenho (INFERÊNCIA, não medido com volume real): `posicao_no_corte` refaz o ranking do período por chamada; a evolução da tela custa
  ~2 rankings por leitura. Com base grande, avaliar cache/visão materializada.

### Como testar
- Banco: `npm run test:rankings-v2-sql` (13 testes + 15 mutações/contraprovas; Postgres 17 descartável; F1 por calço ou `KING_F1_MIGRACAO`).
- Web: `npx vitest run src/auth/ranking.test.ts src/ui/ranking.test.tsx src/game/rankingLocal.test.ts src/ui/recompensaDaPartida.test.tsx`.
- Tela: `CI=1 KING_SHOTS=<raiz>/docs/xp-definitivo/evidencias-ranking-v2 npm run test:e2e:ranking` (workspace `apps/web`).
