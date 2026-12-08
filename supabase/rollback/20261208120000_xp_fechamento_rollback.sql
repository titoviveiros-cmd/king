-- ROLLBACK DO FECHAMENTO DO XP (20261208120000_xp_fechamento.sql) — SEM PERDA DE XP LEGÍTIMO.
--
-- Colar inteiro no SQL Editor e rodar UMA vez, só com autorização. É uma transação: ou tudo, ou nada.
-- ANTES: o servidor volta a NÃO mandar `individual_v3` nem mesa de torneio individual (versão anterior ou flag
-- desligada). O que estiver no outbox desses tipos fica pendente: a porta antiga responde 22023 e nada é gravado.
-- ORDEM: desfazer ESTA depois de qualquer migration posterior (20261208130000…) e ANTES do rollback da
-- 20261207120000_xp_regra3 (que recria os CHECKs sem os motivos da regra 3).
--
--   • EM QUALQUER CASO: a porta king_private.creditar_v3 volta ao texto EXATO da 20261207120000 (sem recálculo,
--     sem os lançamentos novos, redução só na tradicional), e o `king_server` recebe de volta o EXECUTE em
--     cosmeticos_da_sala e creditar_torneio_v1 (onde existirem) — os privilégios exatos de antes.
--   • NENHUM lançamento dos tipos novos (individual_v3, mesa de torneio individual) e nenhuma mesa com redução
--     diária → o esquema volta ao EXATO de antes: CHECKs, índice, coluna `economia`, contador, economia
--     versionada e funções saem.
--   • HÁ lançamentos desses → NADA é apagado: o XP já ganho é legítimo e fica no livro, no saldo e na
--     composição; os CHECKs novos (superconjunto dos antigos) e a economia versionada ficam, sem uso.

begin;

set local lock_timeout = '5s';

do $rollback$
declare
  v_novos       bigint;
  v_com_torneio boolean;
begin
  if to_regclass('king_private.economia_xp') is null then
    raise notice 'xp-fechamento: a migração não está aplicada — nada a fazer';
    return;
  end if;

  -- 1. A porta volta ao texto da 20261207120000 (create or replace: dono, SECURITY DEFINER e GRANTs ficam).
  execute $creditar$
create or replace function king_private.creditar_v3(
  p_lancamento text,
  p_motivo     text,
  p_modalidade text,
  p_fase       text,
  p_iniciada   timestamptz,
  p_terminada  timestamptz,
  p_humanos    smallint,
  p_bots       smallint,
  p_resultado  jsonb
) returns table (player_id uuid, posicao smallint, xp_delta integer, novo boolean)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  c_uuid      constant text := '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
  v_item      jsonb;
  v_chaves    text[];
  v_ids       uuid[];
  v_id        uuid;
  v_excluidos uuid[] := '{}';
  v_trad      boolean;
  v_canonico  text;
  v_partida   uuid;
  v_torneio   uuid;
  v_ifase     integer;
  v_imesa     integer;
  v_fases     text[];
  v_m         text[];
  v_dia       date;
  v_sobreposta boolean;
  v_anteriores integer;
  v_part      boolean;
  v_pos       smallint;
  v_pontos    integer;
  v_base      integer;
  v_bc        integer;
  v_bd        integer;
  v_bf        integer;
  v_total     integer;
  v_reducao   integer;
  v_evento    bigint;
begin
  -- ── 1. VALIDAÇÃO INTEIRA ANTES DE QUALQUER ESCRITA ──
  if p_lancamento is null or p_motivo is null or p_modalidade is null or p_fase is null or p_terminada is null
     or p_humanos is null or p_bots is null or p_resultado is null then
    raise exception 'lançamento incompleto' using errcode = '22023';
  end if;
  if p_terminada > now() + interval '5 minutes' then
    raise exception 'fim no futuro' using errcode = '22023';
  end if;
  if p_iniciada is not null and p_iniciada >= p_terminada then
    raise exception 'o início não é anterior ao fim' using errcode = '22023';
  end if;
  if p_bots < 0 or p_humanos < 1 or p_humanos + p_bots <> 4 then
    raise exception 'composição inválida' using errcode = '22023';
  end if;

  if p_motivo = 'partida_v3' then
    v_trad := true;
    if p_modalidade is distinct from 'tradicional_online' or p_fase is distinct from 'inicial' then
      raise exception 'partida tradicional incoerente' using errcode = '22023';
    end if;
    if p_lancamento !~ ('^' || c_uuid || '$') or p_iniciada is null or p_humanos < 2 then
      raise exception 'partida tradicional inválida' using errcode = '22023';
    end if;
    v_partida  := p_lancamento::uuid;
    v_canonico := v_partida::text;
  elsif p_motivo = 'mesa_torneio_v3' then
    v_trad := false;
    v_fases := case p_modalidade
                 when 'torneio_online_32' then array['inicial', 'quartas', 'semifinal', 'final']
                 when 'torneio_online_16' then array['inicial', 'semifinal', 'final']
               end;
    if v_fases is null then
      raise exception 'modalidade de torneio desconhecida' using errcode = '22023';
    end if;
    v_m := regexp_match(p_lancamento, '^(' || c_uuid || '):([0-9]{1,2}):([0-9]{1,2})$');
    if v_m is null then
      raise exception 'id da mesa inválido' using errcode = '22023';
    end if;
    v_torneio := v_m[1]::uuid;
    v_ifase   := v_m[2]::integer;
    v_imesa   := v_m[3]::integer;
    if v_ifase >= cardinality(v_fases) or v_fases[v_ifase + 1] is distinct from p_fase then
      raise exception 'a fase não bate com o índice da mesa' using errcode = '22023';
    end if;
    -- mesas por fase: 8/4/2/1 na copa (32), 4/2/1 no mini (16)
    if v_imesa >= (1 << (cardinality(v_fases) - 1 - v_ifase)) then
      raise exception 'mesa fora da fase' using errcode = '22023';
    end if;
    v_canonico := v_torneio::text || ':' || v_ifase || ':' || v_imesa;
  else
    raise exception 'motivo desconhecido' using errcode = '22023';
  end if;

  if jsonb_typeof(p_resultado) is distinct from 'array' or jsonb_array_length(p_resultado) <> p_humanos then
    raise exception 'o resultado não traz exatamente os humanos declarados' using errcode = '22023';
  end if;
  for v_item in select e.value from jsonb_array_elements(p_resultado) as e (value) loop
    if jsonb_typeof(v_item) is distinct from 'object' then
      raise exception 'entrada não é objeto' using errcode = '22023';
    end if;
    select array_agg(k.chave order by k.chave) into v_chaves from jsonb_object_keys(v_item) as k (chave);
    -- Campos EXATOS: um `xp`, um `xp_delta`, uma `reducao_diaria` vindos de fora reprovam a chamada.
    if v_chaves is distinct from array['base', 'bonus_classificacao', 'bonus_desempenho', 'bonus_fase',
                                       'participou', 'player_id', 'pontos', 'posicao', 'total']::text[] then
      raise exception 'entrada com campos inesperados' using errcode = '22023';
    end if;
    if jsonb_typeof(v_item -> 'player_id') is distinct from 'string' or (v_item ->> 'player_id') !~ ('^' || c_uuid || '$') then
      raise exception 'player_id inválido (bot e id sorteado não entram)' using errcode = '22023';
    end if;
    if jsonb_typeof(v_item -> 'posicao') is distinct from 'number' or (v_item ->> 'posicao') !~ '^[1-4]$' then
      raise exception 'posição inválida' using errcode = '22023';
    end if;
    if jsonb_typeof(v_item -> 'participou') is distinct from 'boolean' then
      raise exception 'participação inválida' using errcode = '22023';
    end if;
    if jsonb_typeof(v_item -> 'pontos') is distinct from 'number' or (v_item ->> 'pontos') !~ '^-?[0-9]{1,4}$'
       or abs((v_item ->> 'pontos')::integer) > 5000 then
      raise exception 'pontuação inválida' using errcode = '22023';
    end if;
    if jsonb_typeof(v_item -> 'base') is distinct from 'number' or (v_item ->> 'base') !~ '^[0-9]{1,4}$'
       or jsonb_typeof(v_item -> 'total') is distinct from 'number' or (v_item ->> 'total') !~ '^[0-9]{1,4}$'
       or jsonb_typeof(v_item -> 'bonus_classificacao') is distinct from 'number' or (v_item ->> 'bonus_classificacao') !~ '^-?[0-9]{1,4}$'
       or jsonb_typeof(v_item -> 'bonus_desempenho') is distinct from 'number' or (v_item ->> 'bonus_desempenho') !~ '^-?[0-9]{1,4}$'
       or jsonb_typeof(v_item -> 'bonus_fase') is distinct from 'number' or (v_item ->> 'bonus_fase') !~ '^-?[0-9]{1,4}$' then
      raise exception 'composição inválida' using errcode = '22023';
    end if;
    v_base  := (v_item ->> 'base')::integer;
    v_bc    := (v_item ->> 'bonus_classificacao')::integer;
    v_bd    := (v_item ->> 'bonus_desempenho')::integer;
    v_bf    := (v_item ->> 'bonus_fase')::integer;
    v_total := (v_item ->> 'total')::integer;
    if v_base > 1000 or v_total > 1000 or abs(v_bc) > 1000 or abs(v_bd) > 1000 or abs(v_bf) > 1000 then
      raise exception 'composição fora da faixa' using errcode = '22023';
    end if;
    if v_base + v_bc + v_bd + v_bf <> v_total then
      raise exception 'a composição não fecha (base + bônus ≠ total)' using errcode = '22023';
    end if;
    if (v_item -> 'participou') = 'false'::jsonb and (v_base, v_bc, v_bd, v_bf, v_total) <> (0, 0, 0, 0, 0) then
      raise exception 'XP para quem não participou' using errcode = '22023';
    end if;
  end loop;

  select array_agg(distinct (e.value ->> 'player_id')::uuid order by (e.value ->> 'player_id')::uuid)
    into v_ids from jsonb_array_elements(p_resultado) as e (value);
  if cardinality(v_ids) <> p_humanos then
    raise exception 'jogador repetido' using errcode = '22023';
  end if;

  -- ── 2. IDEMPOTÊNCIA. Tradicional: a partida entra UMA vez em `partidas` (se a v1/v2 já a creditou, ou a
  --       própria v3, devolve o que já foi gravado — nunca duas regras para a mesma partida). Mesa: a chave. ──
  if v_trad then
    insert into king_private.partidas (id, iniciada_em, terminada_em, humanos, bots, versao_regra)
    values (v_partida, p_iniciada, p_terminada, p_humanos, p_bots, 3)
    on conflict (id) do nothing;
    if not found then
      return query
        select e.player_id, e.posicao, e.xp_delta, false from public.xp_eventos as e
         where e.partida_id = v_partida order by e.player_id;
      return;
    end if;
  end if;
  insert into king_private.lancamentos_v3
    (id, motivo, modalidade, fase, partida_id, torneio_id, indice_fase, indice_mesa, iniciada_em, terminada_em, humanos, bots)
  values
    (v_canonico, p_motivo, p_modalidade, p_fase, v_partida, v_torneio, v_ifase, v_imesa, p_iniciada, p_terminada, p_humanos, p_bots)
  on conflict (id) do nothing;
  if not found then
    return query
      select e.player_id, e.posicao, e.xp_delta, false from public.xp_eventos as e
       where e.lancamento_v3 = v_canonico order by e.player_id;
    return;
  end if;

  -- ── 3. LINHA DE PROGRESSO de quem ainda existe; LÁPIDE de quem excluiu a conta fica de fora; id que nunca
  --       foi jogador derruba tudo (23503: erro do servidor, nada é gravado). ──
  foreach v_id in array v_ids loop
    begin
      insert into public.progresso (player_id) values (v_id)
      on conflict (player_id) do nothing;
    exception when foreign_key_violation then
      if not exists (select 1 from king_private.contas_excluidas as x where x.player_id = v_id) then
        raise;
      end if;
      v_excluidos := v_excluidos || v_id;
    end;
  end loop;

  -- ── 4. A TRAVA, na mesma ordem das outras portas: v1, v2, torneio e v3 serializam entre si. ──
  perform 1 from public.progresso as g where g.player_id = any (v_ids) order by g.player_id for update;

  -- ── 5. Só agora o passado: sobreposição e redução diária (só na tradicional), e a gravação. ──
  v_dia := (p_terminada at time zone 'America/Sao_Paulo')::date;
  for v_item in
    select e.value from jsonb_array_elements(p_resultado) as e (value) order by (e.value ->> 'player_id')::uuid
  loop
    v_id := (v_item ->> 'player_id')::uuid;
    continue when v_id = any (v_excluidos);
    v_part   := (v_item ->> 'participou')::boolean;
    v_pos    := (v_item ->> 'posicao')::smallint;
    v_pontos := (v_item ->> 'pontos')::integer;
    v_base   := (v_item ->> 'base')::integer;
    v_bc     := (v_item ->> 'bonus_classificacao')::integer;
    v_bd     := (v_item ->> 'bonus_desempenho')::integer;
    v_bf     := (v_item ->> 'bonus_fase')::integer;
    v_total  := (v_item ->> 'total')::integer;
    v_sobreposta := false;
    v_anteriores := 0;
    if v_trad then
      v_sobreposta := exists (
        select 1 from public.xp_eventos as e
          join king_private.partidas as q on q.id = e.partida_id
         where e.player_id = v_id and q.id <> v_partida
           and q.iniciada_em < p_terminada and q.terminada_em > p_iniciada);
      select count(*)::integer into v_anteriores
        from public.xp_eventos as e
        join king_private.partidas as q on q.id = e.partida_id
       where e.player_id = v_id and e.xp_delta > 0
         and (q.terminada_em at time zone 'America/Sao_Paulo')::date = v_dia;
    end if;
    if not v_part or v_sobreposta then
      v_base := 0; v_bc := 0; v_bd := 0; v_bf := 0; v_total := 0;
    end if;
    -- A REDUÇÃO DIÁRIA (regra aprovada, mantida): da 7ª partida tradicional com XP do dia em diante, ÷ 4.
    v_reducao := case when v_trad and v_anteriores >= 6 then v_total - v_total / 4 else 0 end;

    insert into public.xp_eventos (player_id, partida_id, lancamento_v3, motivo, posicao, xp_delta)
    values (v_id, v_partida, v_canonico, p_motivo, v_pos, v_total - v_reducao)
    returning id into v_evento;
    insert into public.xp_composicao_v3
      (evento_id, partida_id, player_id, motivo, modalidade, fase, posicao, pontos,
       base, bonus_classificacao, bonus_desempenho, bonus_fase, reducao_diaria, total)
    values
      (v_evento, v_canonico, v_id, p_motivo, p_modalidade, p_fase, v_pos, v_pontos,
       v_base, v_bc, v_bd, v_bf, v_reducao, v_total - v_reducao);
    update public.progresso as g
       set xp_total = g.xp_total + (v_total - v_reducao), atualizado_em = now()
     where g.player_id = v_id;

    player_id := v_id; posicao := v_pos; xp_delta := v_total - v_reducao; novo := true;
    return next;
  end loop;
end $$
$creditar$;

  -- 2. Os privilégios exatos de antes.
  if to_regprocedure('king_private.cosmeticos_da_sala(uuid[])') is not null then
    grant execute on function king_private.cosmeticos_da_sala(uuid[]) to king_server;
  end if;
  if to_regprocedure('king_private.creditar_torneio_v1(uuid,text,smallint,timestamptz,jsonb)') is not null then
    grant execute on function king_private.creditar_torneio_v1(uuid, text, smallint, timestamptz, jsonb) to king_server;
  end if;

  -- 3. Dados que só o esquema novo aceita? Então ficam (com ele).
  select (select count(*) from king_private.lancamentos_v3
           where motivo = 'individual_v3' or modalidade in ('torneio_individual_32', 'torneio_individual_16'))
       + (select count(*) from public.xp_composicao_v3 where motivo <> 'partida_v3' and reducao_diaria > 0)
    into v_novos;
  if v_novos > 0 then
    raise notice 'xp-fechamento: % lançamento(s) só do esquema novo preservados; a porta voltou à regra 3 anterior', v_novos;
    return;
  end if;

  -- 4. O esquema EXATO de antes.
  v_com_torneio := exists (
    select 1 from pg_catalog.pg_attribute as a
     where a.attrelid = 'public.xp_eventos'::regclass and a.attname = 'torneio_id' and not a.attisdropped);

  drop function king_private.entradas_do_dia_v3(uuid, date);

  alter table public.xp_composicao_v3 drop column economia;
  alter table public.xp_composicao_v3 drop constraint xp_composicao_v3_motivo, drop constraint xp_composicao_v3_reducao;
  alter table public.xp_composicao_v3
    add constraint xp_composicao_v3_motivo  check (motivo in ('partida_v3', 'mesa_torneio_v3')),
    add constraint xp_composicao_v3_reducao check (reducao_diaria >= 0 and (motivo = 'partida_v3' or reducao_diaria = 0));

  alter table public.xp_eventos drop constraint xp_eventos_origem_v3, drop constraint xp_eventos_motivo, drop constraint xp_eventos_delta;
  if v_com_torneio then
    alter table public.xp_eventos drop constraint xp_eventos_origem;
    alter table public.xp_eventos
      add constraint xp_eventos_motivo
        check (motivo in ('partida_concluida', 'torneio_concluido', 'partida_v3', 'mesa_torneio_v3')),
      add constraint xp_eventos_delta check (
        (motivo = 'partida_concluida' and xp_delta between 0 and 150) or
        (motivo = 'torneio_concluido' and xp_delta between 0 and 500) or
        (motivo in ('partida_v3', 'mesa_torneio_v3') and xp_delta between 0 and 1000)),
      add constraint xp_eventos_origem check (
        (motivo = 'partida_concluida' and partida_id is not null and torneio_id is null) or
        (motivo = 'torneio_concluido' and torneio_id is not null and partida_id is null) or
        (motivo in ('partida_v3', 'mesa_torneio_v3') and torneio_id is null));
  else
    alter table public.xp_eventos
      add constraint xp_eventos_motivo check (motivo in ('partida_concluida', 'partida_v3', 'mesa_torneio_v3')),
      add constraint xp_eventos_delta check (
        (motivo = 'partida_concluida' and xp_delta between 0 and 150) or
        (motivo in ('partida_v3', 'mesa_torneio_v3') and xp_delta between 0 and 1000));
  end if;
  alter table public.xp_eventos add constraint xp_eventos_origem_v3 check (
    ((motivo in ('partida_v3', 'mesa_torneio_v3')) = (lancamento_v3 is not null))
    and (motivo <> 'partida_v3' or (partida_id is not null and lancamento_v3 = partida_id::text))
    and (motivo <> 'mesa_torneio_v3' or partida_id is null)
    and (motivo <> 'partida_concluida' or partida_id is not null)
  );

  drop index king_private.lancamentos_v3_por_torneio;
  alter table king_private.lancamentos_v3 drop constraint lancamentos_v3_forma;
  alter table king_private.lancamentos_v3 add constraint lancamentos_v3_forma check (
    (motivo = 'partida_v3' and modalidade = 'tradicional_online' and fase = 'inicial'
       and partida_id is not null and id = partida_id::text and torneio_id is null and indice_fase is null and indice_mesa is null
       and iniciada_em is not null and humanos >= 2)
    or
    (motivo = 'mesa_torneio_v3' and partida_id is null and torneio_id is not null and indice_fase >= 0 and indice_mesa >= 0
       and id = torneio_id::text || ':' || indice_fase || ':' || indice_mesa
       and ((modalidade = 'torneio_online_32' and fase = (array['inicial', 'quartas', 'semifinal', 'final'])[indice_fase + 1])
         or (modalidade = 'torneio_online_16' and fase = (array['inicial', 'semifinal', 'final'])[indice_fase + 1])))
  );

  drop function king_private.xp_da_economia(smallint, text, text, smallint, integer);
  drop table king_private.economia_xp_fatores, king_private.economia_xp_bases, king_private.economia_xp;
  drop function king_private.economia_xp_imutavel();

  raise notice 'xp-fechamento: esquema de volta ao anterior (nenhum lançamento só do esquema novo existia)';
end
$rollback$;

commit;
