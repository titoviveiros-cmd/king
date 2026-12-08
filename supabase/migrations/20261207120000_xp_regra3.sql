-- XP — REGRA 3 (docs/xp-definitivo/CONTRATO.md e SERVIDOR.md). NÃO DESTRUTIVA, compatível com o que está no ar.
--
-- ══ O QUE NASCE ══
--   king_private.lancamentos_v3   uma linha por LANÇAMENTO da regra 3: a partida tradicional online (id = o
--                                 UUID da partida) ou UMA mesa de torneio online (id = '<torneio>:<fase>:<mesa>').
--                                 É a chave de idempotência: o mesmo lançamento reenviado (outbox, reconexão,
--                                 recarga) devolve o que já foi gravado.
--   public.xp_composicao_v3       a composição de cada lançamento (base, bônus de classificação, desempenho e
--                                 fase, redução diária e total), presa ao evento do ledger. RLS: cada conta lê
--                                 só as PRÓPRIAS linhas.
--   king_private.creditar_v3      a ÚNICA porta de escrita. EXECUTE só do `king_server`. Ledger + progresso +
--                                 composição na MESMA transação, com a trava por jogador (FOR UPDATE em ordem
--                                 de player_id) das RPCs atuais, e respeitando a lápide de conta excluída.
--   public.xp_eventos             coluna `lancamento_v3` (+ índice único por lançamento e conta); os motivos
--                                 'partida_v3' e 'mesa_torneio_v3' com teto 1000. Os motivos antigos ficam com
--                                 os MESMOS limites (150; 500 do torneio, onde a migration de torneio existir).
--   king_private.sequencia_de     passa a contar também a partida tradicional da regra 3 ('partida_v3'): a
--                                 sequência de dias não pode quebrar quando a regra ligar. Mesa de torneio não
--                                 qualifica dia (como o torneio de antes).
--
-- ══ QUEM CALCULA O QUÊ ══
-- A CONTA da regra 3 é do motor (`calcularXp`, packages/engine/src/xp/economia.ts), feita no SERVIDOR com os
-- fatos do estado autoritativo (posição, pontos, mãos, participação) — o banco NÃO repete a fórmula. O banco:
--   • confere a forma inteira e a SOMA (base + bônus = total; 0 ≤ total ≤ 1000; quem não participou = 0);
--   • decide o que depende do passado, com as linhas travadas: SOBREPOSIÇÃO (tradicional: partida que se
--     sobrepõe a outra creditada da mesma conta rende 0, como na v1/v2) e a REDUÇÃO DIÁRIA (tradicional: da 7ª
--     partida com XP do dia em diante, total ÷ 4 — a mesma contagem da v2, agora incluindo as da regra 3);
--   • mesa de torneio: sem limite diário novo (decisão pendente do titular) e sem sobreposição.
-- Mudança de confiança a registrar: o VALOR passa a vir do `king_server` (a credencial do servidor, nunca o
-- cliente), dentro de limites que o banco impõe. Ver docs/xp-definitivo/SERVIDOR.md (riscos).
--
-- ══ COMPATIBILIDADE ══
--   • creditar_partida (v1), creditar_partida_v2 e creditar_torneio_v1 NÃO mudam.
--   • Funciona com ou sem 20261124120000_xp_torneio.sql aplicada (detecta a coluna `torneio_id`).
--   • Servidor antigo + banco novo: nada muda. Servidor novo SEM `KING_XP_REGRA=3`: nada muda. Servidor novo
--     com a flag + banco sem esta migration: 42883, o lançamento fica no outbox (nunca troca de regra).
--
-- ══ ROLLBACK ══ supabase/rollback/20261207120000_xp_regra3_rollback.sql (sem perda de XP legítimo).

grant create on schema public to king_progress_owner;
set role king_progress_owner;

-- ══ O REGISTRO DOS LANÇAMENTOS ═══════════════════════════════════════════════════════════════
create table king_private.lancamentos_v3 (
  id            text        primary key,
  motivo        text        not null,
  modalidade    text        not null,
  fase          text        not null,
  -- tradicional: a partida (a mesma tabela das regras 1 e 2: idempotência e sobreposição são as de sempre)
  partida_id    uuid        references king_private.partidas (id),
  -- mesa: o torneio e a posição da mesa na chave (sem FK: o torneio da regra 3 não tem registro próprio)
  torneio_id    uuid,
  indice_fase   smallint,
  indice_mesa   smallint,
  iniciada_em   timestamptz,
  terminada_em  timestamptz not null,
  humanos       smallint    not null,
  bots          smallint    not null,
  registrado_em timestamptz not null default now(),
  constraint lancamentos_v3_composicao check (humanos between 1 and 4 and bots between 0 and 3 and humanos + bots = 4),
  constraint lancamentos_v3_duracao    check (iniciada_em is null or iniciada_em < terminada_em),
  constraint lancamentos_v3_forma check (
    (motivo = 'partida_v3' and modalidade = 'tradicional_online' and fase = 'inicial'
       and partida_id is not null and id = partida_id::text and torneio_id is null and indice_fase is null and indice_mesa is null
       and iniciada_em is not null and humanos >= 2)
    or
    (motivo = 'mesa_torneio_v3' and partida_id is null and torneio_id is not null and indice_fase >= 0 and indice_mesa >= 0
       and id = torneio_id::text || ':' || indice_fase || ':' || indice_mesa
       and ((modalidade = 'torneio_online_32' and fase = (array['inicial', 'quartas', 'semifinal', 'final'])[indice_fase + 1])
         or (modalidade = 'torneio_online_16' and fase = (array['inicial', 'semifinal', 'final'])[indice_fase + 1])))
  )
);

-- ══ O LEDGER GANHA A ORIGEM DA REGRA 3 ═══════════════════════════════════════════════════════
alter table public.xp_eventos add column lancamento_v3 text references king_private.lancamentos_v3 (id);
-- A mesa não tem partida em `king_private.partidas` (pode ter 1 humano; a tabela exige 2+). Para o motivo
-- antigo, a obrigação continua: ver `xp_eventos_origem_v3`.
alter table public.xp_eventos alter column partida_id drop not null;
create unique index xp_eventos_v3_uma_vez on public.xp_eventos (lancamento_v3, player_id) where lancamento_v3 is not null;

-- Os CHECKs de motivo e teto: os antigos com os MESMOS limites, mais os da regra 3 (até 1000).
do $v3$
declare
  v_com_torneio boolean := exists (
    select 1 from pg_catalog.pg_attribute as a
     where a.attrelid = 'public.xp_eventos'::regclass and a.attname = 'torneio_id' and not a.attisdropped);
begin
  alter table public.xp_eventos drop constraint xp_eventos_motivo, drop constraint xp_eventos_delta;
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
end
$v3$;

alter table public.xp_eventos add constraint xp_eventos_origem_v3 check (
  ((motivo in ('partida_v3', 'mesa_torneio_v3')) = (lancamento_v3 is not null))
  and (motivo <> 'partida_v3' or (partida_id is not null and lancamento_v3 = partida_id::text))
  and (motivo <> 'mesa_torneio_v3' or partida_id is null)
  and (motivo <> 'partida_concluida' or partida_id is not null)
);

-- ══ A COMPOSIÇÃO DA REGRA 3 — uma linha por lançamento, presa ao evento ══════════════════════
create table public.xp_composicao_v3 (
  -- Presa ao LANÇAMENTO do ledger: não existe composição sem crédito; excluir a conta leva as duas.
  evento_id           bigint      not null unique references public.xp_eventos (id) on delete cascade,
  partida_id          text        not null references king_private.lancamentos_v3 (id),
  player_id           uuid        not null,
  motivo              text        not null,
  modalidade          text        not null,
  fase                text        not null,
  posicao             smallint    not null,
  pontos              integer     not null,
  base                integer     not null,
  bonus_classificacao integer     not null,
  bonus_desempenho    integer     not null,
  bonus_fase          integer     not null,
  reducao_diaria      integer     not null,
  total               integer     not null,
  regra               smallint    not null default 3,
  criado_em           timestamptz not null default now(),
  constraint xp_composicao_v3_uma_vez primary key (partida_id, player_id, motivo),
  constraint xp_composicao_v3_motivo  check (motivo in ('partida_v3', 'mesa_torneio_v3')),
  constraint xp_composicao_v3_regra   check (regra = 3),
  constraint xp_composicao_v3_posicao check (posicao between 1 and 4),
  constraint xp_composicao_v3_pontos  check (pontos between -5000 and 5000),
  constraint xp_composicao_v3_faixas  check (base between 0 and 1000
    and bonus_classificacao between -1000 and 1000 and bonus_desempenho between -1000 and 1000 and bonus_fase between -1000 and 1000),
  constraint xp_composicao_v3_reducao check (reducao_diaria >= 0 and (motivo = 'partida_v3' or reducao_diaria = 0)),
  -- total = o que foi CREDITADO (= xp_eventos.xp_delta): a composição do motor menos a redução diária.
  constraint xp_composicao_v3_soma    check (total between 0 and 1000
    and total = base + bonus_classificacao + bonus_desempenho + bonus_fase - reducao_diaria)
);
create index xp_composicao_v3_por_jogador on public.xp_composicao_v3 (player_id);

-- ══ A PORTA DE ESCRITA ═══════════════════════════════════════════════════════════════════════
-- p_resultado: [{ player_id, posicao, pontos, participou, base, bonus_classificacao, bonus_desempenho,
--                 bonus_fase, total }, ...] — exatamente os humanos declarados, campos EXATOS.
create function king_private.creditar_v3(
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
end $$;

-- ══ A SEQUÊNCIA DE DIAS CONTA A TRADICIONAL DA REGRA 3 ════════════════════════════════════════
-- O MESMO texto de 20261001120000_sequencia.sql, com o motivo 'partida_v3' ao lado de 'partida_concluida'.
-- `create or replace` preserva dono, privilégios e comentário.
create or replace function king_private.sequencia_de(p_player uuid)
returns table (atual integer, recorde integer, ultimo_dia date, partida uuid)
language sql stable
set search_path = ''
as $$
  with qualificadas as (
    select public.dia_de_sao_paulo(q.terminada_em) as dia, e.id, e.partida_id
      from public.xp_eventos as e
      join king_private.partidas as q on q.id = e.partida_id
      cross join king_private.sequencia_inicio as m
     where e.player_id = p_player
       and e.xp_delta > 0
       and e.motivo in ('partida_concluida', 'partida_v3')
       and q.humanos >= 2
       and e.id > m.ultimo_evento_anterior
       and q.iniciada_em >= m.partidas_a_partir_de
  ),
  ilhas as (
    select d.dia, d.dia - (dense_rank() over (order by d.dia))::integer as ilha from qualificadas as d
  ),
  corridas as (
    select max(i.dia) as fim, count(distinct i.dia)::integer as tamanho from ilhas as i group by i.ilha
  )
  select coalesce((select c.tamanho from corridas as c order by c.fim desc limit 1), 0),
         coalesce((select max(c.tamanho) from corridas as c), 0),
         (select max(c.fim) from corridas as c),
         (select d.partida_id from qualificadas as d order by d.dia desc, d.id limit 1)
$$;

reset role;
revoke create on schema public from king_progress_owner;

-- ══ RLS ═════════════════════════════════════════════════════════════════════════════════════
-- Leitura: só a própria composição. Escrita: nenhuma política — e nenhum GRANT de escrita.
alter table public.xp_composicao_v3 enable row level security;
create policy xp_composicao_v3_leio_a_minha on public.xp_composicao_v3
  for select to authenticated using ((select auth.uid()) = player_id);

-- ══ GRANTS — explícitos, contra os privilégios padrão permissivos do Supabase ═══════════════
revoke all on table public.xp_composicao_v3 from public, anon, authenticated, service_role;
grant select on table public.xp_composicao_v3 to authenticated;
revoke all on table king_private.lancamentos_v3 from public, anon, authenticated, service_role, king_server;
revoke all on function king_private.creditar_v3(text, text, text, text, timestamptz, timestamptz, smallint, smallint, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function king_private.creditar_v3(text, text, text, text, timestamptz, timestamptz, smallint, smallint, jsonb)
  to king_server;

comment on table king_private.lancamentos_v3 is
  'Regra de XP 3: um registro por lançamento (partida tradicional online ou mesa de torneio online). Chave de idempotência.';
comment on table public.xp_composicao_v3 is
  'Composição do XP da regra 3 por lançamento (base, bônus, redução diária, total creditado). Escrita só por king_private.creditar_v3; cada conta lê só as próprias linhas.';
comment on function king_private.creditar_v3(text, text, text, text, timestamptz, timestamptz, smallint, smallint, jsonb) is
  'Regra de XP 3: recebe do servidor autoritativo os fatos e a composição do motor; confere, aplica sobreposição e redução diária (tradicional) e grava ledger + progresso + composição de forma idempotente e atômica.';
