-- RANKINGS v2 (08/12/2026) — evolução REAL de posição e recordes por modalidade da própria conta. SÓ LEITURA.
-- NÃO DESTRUTIVA: não altera nem remove nada de 20261207130000_rankings.sql (a v1 continua no ar e igual).
--
-- ══ O QUE NASCE ══
--
--   king_private.janela_do_ranking(periodo, instante)     as bordas [início, fim) do período de São Paulo que
--                                                          contém o instante (a MESMA conta da v1). Histórico: nulos.
--   king_private.posicao_no_corte(...)                     a posição de UMA conta num retrato do ledger "até o
--                                                          lançamento N" — o mesmo ranking da v1, recortado.
--   king_private.recordes_xp_em(eu, inicio, fim)           os recordes POR MODALIDADE da própria conta, a partir de
--                                                          `public.xp_composicao_v3` (só as linhas dela).
--   king_private.ranking_xp_v2_em(periodo, limite, eu, agora)   a v1 + `eu.evolucao` + `eu.recordes`.
--   public.ranking_xp_v2(periodo, limite)                  a porta da API da tela Ranking (EXECUTE só `authenticated`).
--   king_private.evolucao_do_lancamento_em(eu, lancamento) e public.evolucao_do_lancamento(lancamento): a evolução
--                                                          causada por UM crédito da própria conta (tela de recompensa).
--
-- ══ "EVOLUÇÃO" — O QUE O NÚMERO SIGNIFICA (nada é estimado) ══
--
--   O ledger (`public.xp_eventos`) só cresce e cada lançamento tem `id` sequencial (a ordem de confirmação) e
--   `criado_em`. Isso permite refazer o ranking EXATAMENTE como ele estava em qualquer ponto da fila: o retrato
--   "antes do lançamento N" usa só os lançamentos de id < N (de TODAS as contas); "logo depois de N", id ≤ N.
--
--   • Na tela Ranking (`eu.evolucao`, por período): `antes` = a sua posição no retrato imediatamente ANTERIOR ao seu
--     ÚLTIMO crédito positivo daquele período; `agora` = a sua posição atual (a mesma `eu.posicao` da v1);
--     `subiu` = antes − agora (positivo = subiu; negativo = caiu, porque outros pontuaram depois; 0 = igual).
--     `antes` nulo = você ainda não estava classificado antes desse crédito (entrou no ranking com ele): `subiu`
--     nulo. Sem posição atual (sem XP no período) ou sem crédito no ledger: `evolucao` nula ("—" na tela).
--   • Na recompensa da partida (`evolucao_do_lancamento`): para o crédito N da própria conta, no período (semana,
--     mês de São Paulo, e histórico) em que N foi lançado: `antes` = posição no retrato id < N; `depois` = no
--     retrato id ≤ N. É o efeito exato daquele crédito, e não muda se outros jogarem depois.
--   • Elegibilidade é a de HOJE (conta viva, sem lápide), nos dois retratos: quem foi excluído não "volta" ao passado.
--   • Histórico: o XP no retrato é `xp_total − (lançamentos posteriores ao corte)` — o mesmo agregado da v1 —, e o
--     desempate "quem chegou primeiro" usa só lançamentos anteriores ao corte.
--
-- ══ RECORDES POR MODALIDADE ══
--
--   Fonte: `public.xp_composicao_v3` (gravada só por `king_private.creditar_v3`, junto com o ledger), SÓ as linhas da
--   própria conta. Por modalidade: `lancamentos` (partidas/mesas creditadas), `melhor_xp` (maior XP creditado num
--   lançamento), `xp` (soma no período), `melhor_posicao` (melhor colocação numa mesa). O período é o do
--   lançamento no ledger (`xp_eventos.criado_em`), igual ao ranking. Créditos das regras 1/2 (sem composição) não
--   entram nos recordes por modalidade (entram no XP do ranking, como sempre).
--
-- ══ SÓ RESULTADOS LEGÍTIMOS ══
--
--   O ranking soma `public.xp_eventos`, que só o servidor do jogo escreve (CHECK de motivo + grants). Entram, sem
--   mudar nada aqui, os motivos novos da F1 (`individual_v3`; `mesa_torneio_v3` de mini-torneio individual), porque
--   a soma não filtra motivo. O XP LOCAL (do aparelho) nunca entra: não existe caminho do aparelho para o ledger.
--   Mudar de período não reinicia nada: o histórico é `progresso.xp_total`.
--
-- ══ PRIVACIDADE ══
--
--   Saída: só inteiros, nome público opt-in e avatar autorizado (os da v1). Nenhum uuid, e-mail ou player_id. O
--   `lancamento` pedido em `evolucao_do_lancamento` precisa ser da PRÓPRIA conta; senão a resposta é nula (não
--   revela nada sobre lançamentos alheios).
--
-- ══ DEPENDÊNCIAS E ROLLBACK ══
--
--   Requer 20261207130000_rankings (king_private.ranking_xp_em) e 20261207120000_xp_regra3 (xp_composicao_v3).
--   Compatível com 20261208120000_xp_fechamento (F1): não lê nem fixa motivos.
--   Rollback: supabase/rollback/20261208130000_rankings_v2_rollback.sql (só tira as funções desta migração).
--   Ordem: migration → web. Ao desfazer: web primeiro (a tela volta à v1), depois o rollback.

grant create on schema public to king_progress_owner;
set role king_progress_owner;

-- ══ AS BORDAS DO PERÍODO (a mesma conta da v1) ════════════════════════════════════════════════
create function king_private.janela_do_ranking(p_periodo text, p_instante timestamptz,
                                               out inicio timestamptz, out fim timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_local timestamp := p_instante at time zone 'America/Sao_Paulo';
begin
  if p_periodo = 'semanal' then
    inicio := date_trunc('week', v_local) at time zone 'America/Sao_Paulo';
    fim    := (date_trunc('week', v_local) + interval '7 days') at time zone 'America/Sao_Paulo';
  elsif p_periodo = 'mensal' then
    inicio := date_trunc('month', v_local) at time zone 'America/Sao_Paulo';
    fim    := (date_trunc('month', v_local) + interval '1 month') at time zone 'America/Sao_Paulo';
  end if;
end $$;

-- ══ A POSIÇÃO NUM RETRATO DO LEDGER ══════════════════════════════════════════════════════════
-- p_corte nulo = o ledger inteiro (é a v1). p_inclui = o próprio lançamento `p_corte` entra no retrato.
-- Ordem e filtros IDÊNTICOS aos da v1: XP desc, quem chegou primeiro, player_id; XP > 0; conta viva sem lápide.
create function king_private.posicao_no_corte(p_historico boolean, p_inicio timestamptz, p_fim timestamptz,
                                              p_eu uuid, p_corte bigint, p_inclui boolean)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  with
  elegiveis as (
    select p.id from public.players as p
     where not exists (select 1 from king_private.contas_excluidas as l where l.player_id = p.id)
  ),
  no_corte as (  -- os lançamentos que existiam no retrato
    select e.player_id, e.xp_delta, e.criado_em
      from public.xp_eventos as e
     where (p_corte is null or e.id < p_corte or (p_inclui and e.id = p_corte))
  ),
  periodo as (
    select n.player_id, sum(n.xp_delta)::bigint as xp, max(n.criado_em) filter (where n.xp_delta > 0) as chegou_em
      from no_corte as n
     where not p_historico and n.criado_em >= p_inicio and n.criado_em < p_fim
     group by n.player_id
  ),
  historico as (
    select g.player_id,
           (g.xp_total - coalesce((select sum(e.xp_delta) from public.xp_eventos as e
                                    where e.player_id = g.player_id and p_corte is not null
                                      and (e.id > p_corte or (e.id = p_corte and not p_inclui))), 0))::bigint as xp,
           coalesce((select max(n.criado_em) from no_corte as n where n.player_id = g.player_id and n.xp_delta > 0),
                    case when not exists (select 1 from public.xp_eventos as e
                                           where e.player_id = g.player_id and e.xp_delta > 0 and p_corte is not null
                                             and (e.id > p_corte or (e.id = p_corte and not p_inclui)))
                         then g.atualizado_em end) as chegou_em
      from public.progresso as g
     where p_historico
  ),
  pontos as (select * from periodo union all select * from historico),
  ordenado as (
    select s.player_id,
           row_number() over (order by s.xp desc, s.chegou_em asc nulls last, s.player_id asc)::integer as posicao
      from pontos as s
      join elegiveis as el on el.id = s.player_id
     where s.xp > 0
  )
  select o.posicao from ordenado as o where o.player_id = p_eu
$$;

-- ══ RECORDES POR MODALIDADE DA PRÓPRIA CONTA ═════════════════════════════════════════════════
create function king_private.recordes_xp_em(p_eu uuid, p_inicio timestamptz, p_fim timestamptz)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'modalidade', r.modalidade, 'lancamentos', r.lancamentos, 'melhor_xp', r.melhor_xp,
           'xp', r.xp, 'melhor_posicao', r.melhor_posicao) order by r.modalidade), '[]'::jsonb)
    from (
      select c.modalidade, count(*)::integer as lancamentos, max(c.total)::integer as melhor_xp,
             sum(c.total)::integer as xp, min(c.posicao)::integer as melhor_posicao
        from public.xp_composicao_v3 as c
        join public.xp_eventos as e on e.id = c.evento_id and e.player_id = c.player_id
       where c.player_id = p_eu
         and (p_inicio is null or (e.criado_em >= p_inicio and e.criado_em < p_fim))
         and not exists (select 1 from king_private.contas_excluidas as l where l.player_id = p_eu)
       group by c.modalidade
    ) as r
$$;

-- ══ O RANKING v2: a v1 + evolução + recordes no bloco do próprio jogador ═══════════════════════
create function king_private.ranking_xp_v2_em(p_periodo text, p_limite integer, p_eu uuid, p_agora timestamptz)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_r       jsonb := king_private.ranking_xp_em(p_periodo, p_limite, p_eu, p_agora);  -- valida os argumentos
  v_eu      jsonb := v_r -> 'eu';
  v_hist    boolean := p_periodo = 'historico';
  v_inicio  timestamptz;
  v_fim     timestamptz;
  v_agora   integer;
  v_ultimo  bigint;
  v_antes   integer;
  v_evol    jsonb := null;
begin
  if v_eu is null or jsonb_typeof(v_eu) = 'null' then
    return v_r;
  end if;
  select j.inicio, j.fim into v_inicio, v_fim from king_private.janela_do_ranking(p_periodo, p_agora) as j;

  v_agora := (v_eu ->> 'posicao')::integer;
  if v_agora is not null then
    -- o ÚLTIMO crédito positivo desta conta no período (no histórico, de todo o ledger)
    select max(e.id) into v_ultimo
      from public.xp_eventos as e
     where e.player_id = p_eu and e.xp_delta > 0
       and (v_hist or (e.criado_em >= v_inicio and e.criado_em < v_fim));
    if v_ultimo is not null then
      v_antes := king_private.posicao_no_corte(v_hist, v_inicio, v_fim, p_eu, v_ultimo, false);
      v_evol := jsonb_build_object('antes', v_antes, 'agora', v_agora,
                                   'subiu', case when v_antes is null then null else v_antes - v_agora end);
    end if;
  end if;

  v_eu := v_eu || jsonb_build_object('evolucao', coalesce(v_evol, 'null'::jsonb),
                                     'recordes', king_private.recordes_xp_em(p_eu, v_inicio, v_fim));
  return jsonb_set(v_r, '{eu}', v_eu);
end $$;

-- ══ A EVOLUÇÃO CAUSADA POR UM CRÉDITO DA PRÓPRIA CONTA ═══════════════════════════════════════
create function king_private.evolucao_do_lancamento_em(p_eu uuid, p_lancamento bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_quando timestamptz;
  v_saida  jsonb := '{}'::jsonb;
  v_p      text;
  v_inicio timestamptz;
  v_fim    timestamptz;
begin
  if p_eu is null or p_lancamento is null then
    return null;
  end if;
  select e.criado_em into v_quando
    from public.xp_eventos as e
   where e.id = p_lancamento and e.player_id = p_eu and e.xp_delta > 0
     and not exists (select 1 from king_private.contas_excluidas as l where l.player_id = p_eu);
  if v_quando is null then
    return null;  -- não é da conta, não existe, ou não rendeu XP: nada a mostrar (e nada revelado)
  end if;
  foreach v_p in array array['semanal', 'mensal', 'historico'] loop
    select j.inicio, j.fim into v_inicio, v_fim from king_private.janela_do_ranking(v_p, v_quando) as j;
    v_saida := v_saida || jsonb_build_object(v_p, jsonb_build_object(
      'antes',  king_private.posicao_no_corte(v_p = 'historico', v_inicio, v_fim, p_eu, p_lancamento, false),
      'depois', king_private.posicao_no_corte(v_p = 'historico', v_inicio, v_fim, p_eu, p_lancamento, true)));
  end loop;
  return v_saida;
end $$;

-- ══ AS PORTAS DA API ════════════════════════════════════════════════════════════════════════
create function public.ranking_xp_v2(periodo text, limite integer default 50)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  -- QUEM PERGUNTA: o `sub` do JWT verificado (o mesmo jeito da v1).
  v_uid uuid := nullif(coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
                                nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'), '')::uuid;
begin
  return king_private.ranking_xp_v2_em(ranking_xp_v2.periodo, ranking_xp_v2.limite, v_uid, now());
end $$;

create function public.evolucao_do_lancamento(lancamento bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := nullif(coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
                                nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'), '')::uuid;
begin
  return king_private.evolucao_do_lancamento_em(v_uid, evolucao_do_lancamento.lancamento);
end $$;

reset role;
revoke create on schema public from king_progress_owner;

-- ══ GRANTS — explícitos, contra os privilégios padrão permissivos do Supabase ═══════════════
revoke all on function king_private.janela_do_ranking(text, timestamptz)
  from public, anon, authenticated, service_role, king_server;
revoke all on function king_private.posicao_no_corte(boolean, timestamptz, timestamptz, uuid, bigint, boolean)
  from public, anon, authenticated, service_role, king_server;
revoke all on function king_private.recordes_xp_em(uuid, timestamptz, timestamptz)
  from public, anon, authenticated, service_role, king_server;
revoke all on function king_private.ranking_xp_v2_em(text, integer, uuid, timestamptz)
  from public, anon, authenticated, service_role, king_server;
revoke all on function king_private.evolucao_do_lancamento_em(uuid, bigint)
  from public, anon, authenticated, service_role, king_server;
revoke all on function public.ranking_xp_v2(text, integer) from public, anon, authenticated, service_role, king_server;
revoke all on function public.evolucao_do_lancamento(bigint) from public, anon, authenticated, service_role, king_server;
grant execute on function public.ranking_xp_v2(text, integer) to authenticated;
grant execute on function public.evolucao_do_lancamento(bigint) to authenticated;

comment on function public.ranking_xp_v2(text, integer) is
  'Ranking de XP v2: o da v1 + evolução real da própria posição (antes do último crédito do período × agora) e recordes por modalidade da própria conta. Só leitura; sem identificadores.';
comment on function public.evolucao_do_lancamento(bigint) is
  'Posição antes e logo depois de UM crédito da própria conta (semana, mês e histórico do lançamento). Nulo se o lançamento não for da conta.';
