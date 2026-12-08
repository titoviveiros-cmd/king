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
- **Evolução de posição** ("subiu 3 posições"): não existe, porque não há histórico de posições. Fica para depois, com um snapshot periódico (por exemplo, fim de cada semana) numa tabela própria.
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
