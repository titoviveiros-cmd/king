-- RANKINGS DE XP (07/12/2026) — semanal, mensal e histórico, entre jogadores. SÓ LEITURA.
--
-- ══ O QUE NASCE ══
--
--   public.ranking_xp(periodo, limite)     a porta da API (PostgREST `rpc`). SECURITY DEFINER, EXECUTE só
--                                          de `authenticated`. Lê quem pergunta do JWT e chama a função
--                                          interna com o relógio do banco.
--   king_private.ranking_xp_em(...)        o cálculo, com o "agora" e o jogador como argumentos — é o que
--                                          torna a virada de semana e de mês testável. Ninguém de fora executa.
--   public.xp_eventos (criado_em)          um índice, para o filtro de data não varrer o ledger inteiro.
--   SELECT (id, display_name, avatar_id) em public.players para o dono `king_progress_owner`, com uma
--   política de leitura só para ele: o nome público e o avatar escolhido moram lá, sob RLS "cada um lê
--   o próprio". Nenhum outro papel ganha nada em `players`.
--
-- ══ AS REGRAS ══
--
--   Base: só o LEDGER (`public.xp_eventos`), que só o servidor do jogo escreve. Nada do aparelho conta.
--     semanal   soma de xp_delta com criado_em em [segunda 00:00, segunda seguinte 00:00) de São Paulo;
--     mensal    soma de xp_delta com criado_em em [dia 1 00:00, dia 1 do mês seguinte 00:00) de São Paulo;
--     historico public.progresso.xp_total (o agregado conferível contra o ledger).
--   A data é a do LANÇAMENTO (relógio do banco), não a do fim da partida: um crédito que o outbox
--   entrega depois da virada conta no período em que entrou.
--   Entra quem tem XP > 0 no período. Conta sem eventos fica fora do topo e recebe só o próprio bloco.
--   O nível é sempre o do XP TOTAL, pela curva oficial (`public.nivel_de`), em qualquer período.
--   Renovar o período NÃO zera nada: é só o filtro de data. XP, nível e itens ficam como estão.
--
-- ══ DESEMPATE (determinístico) ══
--
--   1. XP do período, maior primeiro;
--   2. quem chegou ao valor PRIMEIRO: o instante do último lançamento positivo que compôs o valor
--      (no histórico, de todo o ledger; sem lançamento, `progresso.atualizado_em`), mais antigo primeiro;
--   3. por fim `player_id` — chave estável usada SÓ para ordenar, nunca devolvida.
--   Com isso, para passar quem está logo acima é preciso XP ESTRITAMENTE maior: `faltam` = XP dele − o
--   seu + 1.
--
-- ══ PRIVACIDADE ══
--
--   A saída tem posição, nome público (`players.display_name`, até 14 caracteres, ou null), avatar
--   (`players.avatar_id` só se for do catálogo E liberado pelo nível do jogador; senão null), nível e XP.
--   Nunca e-mail, `player_id`, UUID ou outro identificador. Conta excluída some com o `players`
--   (cascata); conta com LÁPIDE (`king_private.contas_excluidas`) fica fora mesmo se a linha existir.
--   Hoje NINGUÉM escreve `display_name` nem `avatar_id` (o apelido e o bicho vivem na sala): até haver
--   um caminho de escrita aprovado, todos aparecem como null e a tela mostra "Jogador".
--
-- ══ O QUE NÃO EXISTE ══
--
--   Evolução de posição ("subiu 3"): não há histórico de posições. Exige snapshot periódico — futuro.
--
-- ══ DEPENDÊNCIAS E ROLLBACK ══
--
--   Requer 20260925120000_progresso, 20261025130000_credito_com_conta_excluida (lápide) e
--   20261202120000_avatares (`king_private.nivel_do_avatar`). Não depende do XP de torneio nem da regra 3:
--   lê só colunas que existem desde a primeira versão do ledger.
--   Rollback: supabase/rollback/20261207130000_rankings_rollback.sql (tira as duas funções, o índice, a
--   política e o SELECT; XP, ledger e perfis ficam intactos).

-- ══ LEITURA DO PERFIL PÚBLICO, SÓ PARA O DONO DAS FUNÇÕES ══════════════════════════════════════
grant select (id, display_name, avatar_id) on table public.players to king_progress_owner;
create policy players_ranking_le_o_perfil_publico on public.players
  for select to king_progress_owner using (true);

grant create on schema public to king_progress_owner;
set role king_progress_owner;

create index xp_eventos_por_data on public.xp_eventos (criado_em);

-- ══ O CÁLCULO ═══════════════════════════════════════════════════════════════════════════════
create function king_private.ranking_xp_em(p_periodo text, p_limite integer, p_eu uuid, p_agora timestamptz)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_local  timestamp;
  v_inicio timestamptz;
  v_fim    timestamptz;
  v_limite integer;
  v_topo   jsonb;
  v_eu     jsonb;
  v_total  integer;
begin
  if p_periodo is null or p_periodo not in ('semanal', 'mensal', 'historico') then
    raise exception 'período inválido (semanal, mensal ou historico)' using errcode = '22023';
  end if;
  if p_limite is null or p_limite < 1 then
    raise exception 'limite inválido' using errcode = '22023';
  end if;
  if p_agora is null then
    raise exception 'sem relógio' using errcode = '22023';
  end if;
  v_limite := least(p_limite, 100);

  -- As bordas no relógio de PAREDE de São Paulo, devolvidas como instantes.
  v_local := p_agora at time zone 'America/Sao_Paulo';
  if p_periodo = 'semanal' then
    v_inicio := date_trunc('week', v_local) at time zone 'America/Sao_Paulo';
    v_fim    := (date_trunc('week', v_local) + interval '7 days') at time zone 'America/Sao_Paulo';
  elsif p_periodo = 'mensal' then
    v_inicio := date_trunc('month', v_local) at time zone 'America/Sao_Paulo';
    v_fim    := (date_trunc('month', v_local) + interval '1 month') at time zone 'America/Sao_Paulo';
  end if;

  with
  elegiveis as (  -- conta viva, com perfil, sem lápide
    select p.id, p.display_name, p.avatar_id
      from public.players as p
     where not exists (select 1 from king_private.contas_excluidas as l where l.player_id = p.id)
  ),
  periodo as (
    select e.player_id, sum(e.xp_delta)::bigint as xp, max(e.criado_em) filter (where e.xp_delta > 0) as chegou_em
      from public.xp_eventos as e
     where p_periodo <> 'historico'
       and e.criado_em >= v_inicio and e.criado_em < v_fim
     group by e.player_id
  ),
  historico as (
    select g.player_id, g.xp_total::bigint as xp,
           coalesce((select max(e.criado_em) from public.xp_eventos as e
                      where e.player_id = g.player_id and e.xp_delta > 0), g.atualizado_em) as chegou_em
      from public.progresso as g
     where p_periodo = 'historico'
  ),
  pontos as (
    select * from periodo union all select * from historico
  ),
  ordenado as (
    select row_number() over (order by s.xp desc, s.chegou_em asc nulls last, s.player_id asc)::integer as posicao,
           s.player_id, s.xp, el.display_name,
           public.nivel_de(coalesce(g.xp_total, 0)) as nivel,
           el.avatar_id
      from pontos as s
      join elegiveis as el on el.id = s.player_id
      left join public.progresso as g on g.player_id = s.player_id
     where s.xp > 0
  ),
  publico as (
    select o.posicao, o.player_id, o.xp, o.nivel,
           o.display_name as nome,
           case when king_private.nivel_do_avatar(o.avatar_id) <= o.nivel then o.avatar_id end as avatar,
           lag(o.xp) over (order by o.posicao) as xp_acima
      from ordenado as o
  )
  select
    coalesce((select jsonb_agg(jsonb_build_object('posicao', t.posicao, 'nome', t.nome, 'avatar', t.avatar,
                                                  'nivel', t.nivel, 'xp', t.xp) order by t.posicao)
                from publico as t where t.posicao <= v_limite), '[]'::jsonb),
    (select count(*)::integer from publico),
    (select jsonb_build_object('posicao', m.posicao, 'nome', m.nome, 'avatar', m.avatar, 'nivel', m.nivel, 'xp', m.xp,
                               'faltam', case when m.xp_acima is null then null else m.xp_acima - m.xp + 1 end,
                               'no_topo', m.posicao <= v_limite)
       from publico as m where m.player_id = p_eu)
    into v_topo, v_total, v_eu;

  -- Fora do ranking (sem XP no período), mas com conta viva: o próprio bloco, sem posição.
  if v_eu is null and p_eu is not null then
    select jsonb_build_object('posicao', null, 'nome', el.display_name,
                              'avatar', case when king_private.nivel_do_avatar(el.avatar_id)
                                                  <= public.nivel_de(coalesce(g.xp_total, 0)) then el.avatar_id end,
                              'nivel', public.nivel_de(coalesce(g.xp_total, 0)), 'xp', 0,
                              'faltam', null, 'no_topo', false)
      into v_eu
      from public.players as el
      left join public.progresso as g on g.player_id = el.id
     where el.id = p_eu
       and not exists (select 1 from king_private.contas_excluidas as l where l.player_id = el.id);
  end if;

  return jsonb_build_object(
    'periodo', p_periodo,
    'inicio', v_inicio,
    'fim', v_fim,
    'limite', v_limite,
    'total', v_total,
    'topo', v_topo,
    'eu', v_eu
  );
end $$;

-- ══ A PORTA DA API ══════════════════════════════════════════════════════════════════════════
create function public.ranking_xp(periodo text, limite integer default 50)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  -- QUEM PERGUNTA: o `sub` do JWT verificado, lido do mesmo lugar que `auth.uid()` (este papel não tem
  -- acesso ao schema `auth`; ver 20261117120000_cosmeticos.sql).
  v_uid uuid := nullif(coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
                                nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'), '')::uuid;
begin
  return king_private.ranking_xp_em(ranking_xp.periodo, ranking_xp.limite, v_uid, now());
end $$;

reset role;
revoke create on schema public from king_progress_owner;

-- ══ GRANTS — explícitos, contra os privilégios padrão permissivos do Supabase ═══════════════
revoke all on function king_private.ranking_xp_em(text, integer, uuid, timestamptz)
  from public, anon, authenticated, service_role, king_server;
revoke all on function public.ranking_xp(text, integer) from public, anon, authenticated, service_role, king_server;
grant execute on function public.ranking_xp(text, integer) to authenticated;

comment on function public.ranking_xp(text, integer) is
  'Ranking de XP (semanal/mensal de São Paulo, ou historico) a partir do ledger. Só leitura; sem identificadores na saída.';
comment on function king_private.ranking_xp_em(text, integer, uuid, timestamptz) is
  'Cálculo do ranking com relógio e jogador explícitos (testável). Só o dono executa.';
