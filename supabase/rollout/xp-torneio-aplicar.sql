-- XP DE TORNEIO — APLICAR. COLAR ESTE ARQUIVO INTEIRO NO SQL EDITOR E RODAR UMA VEZ (com autorização).
--
-- ARQUIVO GERADO por scripts/montar-rollout-xp-torneio.mjs — não editar à mão.
-- Migração dentro dele, com o texto idêntico ao do repositório:
--   supabase/migrations/20261124120000_xp_torneio.sql  sha256 2dad37393e9cb9f0430c135ce08553bbe890a73b81d7ad92fcc0faa839fd79ab
--
-- Antes: supabase/rollout/xp-torneio-checkpoint-1-antes.sql (VEREDITO = true).
-- Depois: supabase/rollout/xp-torneio-checkpoint-3-depois.sql (VEREDITO = true).
-- A política NASCE DESLIGADA. Ligar é outro passo: xp-torneio-ativar.sql.

begin;

-- XP DO TORNEIO ONLINE — política por modalidade (PR #20). Valores-base APROVADOS pelo dono em 24/11/2026:
--   320 / 280 / 250 / 220 / 100 / 50 (torneio 32·2+, 16·2+, 32·1, 16·1, tradicional, individual).
--
-- NASCE DESLIGADA: king_private.politica_xp.torneio_ativo = false. Com ela desligada, creditar_torneio_v1
-- RECUSA (55000) e nada é gravado. Aplicar SÓ pelo rollout (supabase/rollout/xp-torneio-aplicar.sql, uma
-- transação, com conferências) e SÓ com autorização expressa. Rollback: supabase/rollback/20261124120000_xp_torneio_rollback.sql.
-- Testada em PostgreSQL 17 real descartável: npm run test:xp-torneio-sql (scripts/testar-xp-torneio-sql.mjs).
--
-- DESENHO (o mesmo da v2):
--   • o servidor manda FATOS por conta (mesas: fase, posição oficial, participação da sala); o banco
--     calcula o XP — ninguém, nem a credencial do servidor, escolhe quanto XP alguém ganha;
--   • `king_server` ganha EXECUTE em UMA função nova e nada mais;
--   • idempotente por torneio (PK) e por (torneio, conta) (índice único): retry, reconexão, restart e
--     reprocessamento devolvem o que já foi gravado;
--   • concorrência: FOR UPDATE em progresso, como na v2; a contagem do dia (anti-farm) é feita com as
--     linhas travadas;
--   • TRÊS chaves para ligar: código aprovado + `KING_XP_PROPORCIONAL=1` no servidor + a chave
--     `king_private.politica_xp.torneio_ativo` (padrão FALSE). Com o padrão, a função RECUSA.
--   • A v2 (partida tradicional) não muda: mesmo teto 150, mesmo motivo, mesma função.
--
-- REVISTA EM 29/11/2026, ANTES de ser aplicada em qualquer ambiente (docs/xp-proporcional/FRAUDE-E-ABANDONO.md):
--   • o crédito traz TODAS as contas humanas do elenco (contas = humanos), inclusive as que recebem zero;
--   • o BANCO conta os humanos EFETIVOS (participação real em ao menos uma mesa) e deles tira a categoria
--     e o limite diário — o número de humanos enviado pelo servidor não decide mais o XP;
--   • abandono definitivo = zero para quem abandonou; a conta segue nos fatos;
--   • o reenvio com fatos DIFERENTES não muda crédito nenhum e fica registrado (reenvios_divergentes).


create table king_private.politica_xp (
  id             boolean primary key default true check (id),
  torneio_ativo  boolean not null default false,
  atualizado_em  timestamptz not null default now()
);
insert into king_private.politica_xp (id) values (true);

create table king_private.torneios (
  id           uuid primary key,
  formato      text not null check (formato in ('mini16', 'copa32')),
  humanos      smallint not null check (humanos between 1 and 32),   -- o elenco fechado (só registro)
  -- Contados pelo banco. D3: 2 ou mais = "2+". A categoria e o limite diário usam `humanos_efetivos`.
  humanos_efetivos   smallint not null check (humanos_efetivos between 0 and humanos),
  -- Dos efetivos, quantos NÃO abandonaram (só auditoria: mede quanto a categoria depende de quem saiu).
  efetivos_ate_o_fim smallint not null check (efetivos_ate_o_fim between 0 and humanos_efetivos),
  -- SHA-256 dos fatos normalizados: reconhece o reenvio divergente sem guardar conta nenhuma aqui.
  fatos_sha256         text not null check (fatos_sha256 ~ '^[0-9a-f]{64}$'),
  reenvios_divergentes integer not null default 0 check (reenvios_divergentes >= 0),
  divergiu_em          timestamptz,
  encerrado_em timestamptz not null,
  creditado_em timestamptz not null default now()
);

-- Um livro só: o lançamento do torneio mora em xp_eventos, com origem explícita.
alter table public.xp_eventos alter column partida_id drop not null;
alter table public.xp_eventos add column torneio_id uuid references king_private.torneios (id);
alter table public.xp_eventos drop constraint xp_eventos_motivo;
alter table public.xp_eventos add constraint xp_eventos_motivo
  check (motivo in ('partida_concluida', 'torneio_concluido'));
alter table public.xp_eventos add constraint xp_eventos_origem check (
  (motivo = 'partida_concluida' and partida_id is not null and torneio_id is null) or
  (motivo = 'torneio_concluido' and torneio_id is not null and partida_id is null));
alter table public.xp_eventos drop constraint xp_eventos_delta;
alter table public.xp_eventos add constraint xp_eventos_delta check (
  (motivo = 'partida_concluida' and xp_delta between 0 and 150) or
  (motivo = 'torneio_concluido' and xp_delta between 0 and 500));
create unique index xp_eventos_torneio_uma_vez on public.xp_eventos (torneio_id, player_id)
  where motivo = 'torneio_concluido';

-- AS MESAS DE UMA CONTA TÊM A ESTRUTURA REAL DE UM TORNEIO? A mesma checagem de mesasCoerentes() (TS).
-- p_mesas: [{ "fase": 0.., "posicao": 1..4, "participou": bool }, ...] em ordem de fase.
-- FAIL-SAFE: qualquer dado ausente, nulo, mal tipado ou incoerente dá FALSE, nunca NULL.
-- (Usa IS DISTINCT FROM em toda checagem: com NULL, uma comparação comum vira NULL e o IF não dispara.)
-- Estrutura exigida: fases 0, 1, 2… consecutivas (a pessoa joga toda fase até cair); nas mesas antes da
-- última, posição 1 ou 2 (só os dois primeiros avançam); a última, se não for a final, com posição 3 ou 4.
create function king_private.mesas_coerentes_v1(p_formato text, p_mesas jsonb) returns boolean
language plpgsql immutable
set search_path = ''
as $$
declare
  v_fases integer := case p_formato when 'copa32' then 4 when 'mini16' then 3 end;
  v_total integer;
  v_mesa  jsonb;
  v_pos   integer;
begin
  if v_fases is null or jsonb_typeof(p_mesas) is distinct from 'array' then return false; end if;
  v_total := jsonb_array_length(p_mesas);
  if v_total < 1 or v_total > v_fases then return false; end if;
  for i in 0 .. v_total - 1 loop
    v_mesa := p_mesas -> i;
    if jsonb_typeof(v_mesa) is distinct from 'object'
       or jsonb_typeof(v_mesa -> 'fase') is distinct from 'number'
       or jsonb_typeof(v_mesa -> 'posicao') is distinct from 'number'
       or jsonb_typeof(v_mesa -> 'participou') is distinct from 'boolean'
       or (v_mesa ->> 'fase') is distinct from i::text            -- fases consecutivas a partir de 0
       or (v_mesa ->> 'posicao') !~ '^[1-4]$' then
      return false;
    end if;
    v_pos := (v_mesa ->> 'posicao')::integer;
    if i < v_total - 1 and v_pos > 2 then return false; end if;   -- quem ficou em 3º/4º não avançou
  end loop;
  return not (v_total < v_fases and v_pos <= 2);                   -- 1º/2º antes da final teria avançado
end $$;

-- HUMANO EFETIVO: mesas coerentes e participação real em ao menos UMA mesa concluída. A mesma regra de
-- contaEfetiva() (TS). Não olha abandono: quem jogou uma mesa de verdade e depois abandonou recebe zero,
-- mas conta para a categoria de quem ficou. É O ÚNICO LUGAR dessa regra no banco (decisão ainda aberta).
create function king_private.conta_efetiva_v1(p_formato text, p_mesas jsonb) returns boolean
language plpgsql immutable
set search_path = ''
as $$
begin
  if not king_private.mesas_coerentes_v1(p_formato, p_mesas) then return false; end if;
  return exists (select 1 from jsonb_array_elements(p_mesas) as m (value) where m.value -> 'participou' = 'true'::jsonb);
end $$;

-- O XP de um torneio para uma conta que NÃO abandonou — o MESMO cálculo de xpDoTorneio() (TS). Inteiros,
-- divisão truncada. XP = base da modalidade × fator da colocação final / 100; ÷4 acima do limite diário;
-- teto 500. p_efetivos = humanos EFETIVOS do torneio (0 = nenhuma modalidade = zero). Qualquer dado
-- ausente, nulo ou incoerente dá ZERO.
create function king_private.xp_do_torneio_v1(
  p_formato text, p_efetivos smallint, p_mesas jsonb, p_torneios_no_dia integer
) returns integer
language plpgsql immutable
set search_path = ''
as $$
declare
  v_base     integer := case
                          when p_formato = 'copa32' and p_efetivos >= 2 then 320
                          when p_formato = 'mini16' and p_efetivos >= 2 then 280
                          when p_formato = 'copa32' and p_efetivos = 1 then 250
                          when p_formato = 'mini16' and p_efetivos = 1 then 220
                        end;
  v_fases    integer := case p_formato when 'copa32' then 4 when 'mini16' then 3 end;
  v_total    integer;
  v_jogadas  integer;
  v_ultima   jsonb;
  v_pos      integer;
  v_restam   integer;
  v_fator    integer;
  v_xp       integer;
  v_limite   integer := case when p_efetivos = 1 then 2 else 3 end;
begin
  if v_base is null or p_torneios_no_dia is null or p_torneios_no_dia < 0 then return 0; end if;
  if not king_private.mesas_coerentes_v1(p_formato, p_mesas) then return 0; end if;
  v_total := jsonb_array_length(p_mesas);
  select count(*) into v_jogadas from jsonb_array_elements(p_mesas) as m (value) where m.value -> 'participou' = 'true'::jsonb;
  v_ultima := p_mesas -> (v_total - 1);
  v_pos := (v_ultima ->> 'posicao')::integer;
  v_restam := v_fases - v_total;                                   -- fases que faltavam depois da última
  -- D4: participação elegível = a última mesa jogada de verdade e ao menos metade das mesas
  if (v_ultima ->> 'participou')::boolean is distinct from true or v_jogadas * 2 < v_total then return 0; end if;
  v_fator := case
               when v_restam = 0 then case v_pos when 1 then 150 when 2 then 130 when 3 then 115 else 100 end
               when v_restam = 1 then 80
               when v_restam = 2 and v_fases = 4 then 65
               else 50
             end;
  v_xp := (v_base * v_fator) / 100;
  if p_torneios_no_dia >= v_limite then v_xp := v_xp / 4; end if;
  return least(v_xp, 500);
end $$;

-- O CRÉDITO. p_contas: [{ "player_id": uuid, "abandonou": bool, "mesas": [...] }, ...] — TODAS as contas
-- humanas do elenco, exatamente p_humanos delas, com campos exatos (um "xp" a mais reprova a chamada).
create function king_private.creditar_torneio_v1(
  p_torneio uuid, p_formato text, p_humanos smallint, p_encerrado timestamptz, p_contas jsonb
) returns table (player_id uuid, xp_delta integer, novo boolean)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_conta     jsonb;
  v_id        uuid;
  v_ids       uuid[] := '{}';
  v_dia       date;
  v_no_dia    integer;
  v_xp        integer;
  v_ultima    jsonb;
  v_chaves    text[];
  v_efetivos  smallint := 0;
  v_ate_o_fim smallint := 0;
  v_sha       text;
begin
  -- 1. a terceira chave (linha ausente ou nula = desligada)
  if (select torneio_ativo from king_private.politica_xp where id) is distinct from true then
    raise exception 'XP de torneio desligado' using errcode = '55000';
  end if;
  -- 2. formato dos fatos (o servidor já validou; o banco valida de novo)
  -- (toda checagem tolera NULL: coalesce / IS DISTINCT FROM — NULL nunca passa por "válido")
  if p_torneio is null or p_formato is null or p_formato not in ('mini16', 'copa32') or p_humanos is null or p_humanos < 1
     or p_humanos > (case p_formato when 'copa32' then 32 else 16 end) or p_encerrado is null
     or jsonb_typeof(p_contas) is distinct from 'array' then
    raise exception 'crédito de torneio inválido' using errcode = '22023';
  end if;
  if p_encerrado > now() + interval '5 minutes' then
    raise exception 'fim do torneio no futuro' using errcode = '22023';
  end if;
  if jsonb_array_length(p_contas) <> p_humanos then
    raise exception 'o crédito não traz exatamente os humanos do elenco' using errcode = '22023';
  end if;
  for v_conta in select value from jsonb_array_elements(p_contas) loop
    if jsonb_typeof(v_conta) is distinct from 'object' then
      raise exception 'conta inválida no crédito de torneio' using errcode = '22023';
    end if;
    select array_agg(k.chave order by k.chave) into v_chaves from jsonb_object_keys(v_conta) as k (chave);
    if v_chaves is distinct from array['abandonou', 'mesas', 'player_id']::text[]
       or jsonb_typeof(v_conta -> 'abandonou') is distinct from 'boolean' then
      raise exception 'conta com campos inesperados no crédito de torneio' using errcode = '22023';
    end if;
    if coalesce(v_conta ->> 'player_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or jsonb_typeof(v_conta -> 'mesas') is distinct from 'array' or jsonb_array_length(v_conta -> 'mesas') < 1
       or jsonb_array_length(v_conta -> 'mesas') > (case p_formato when 'copa32' then 4 else 3 end)
       or coalesce(((v_conta -> 'mesas') -> (jsonb_array_length(v_conta -> 'mesas') - 1)) ->> 'posicao', '') !~ '^[1-4]$' then
      raise exception 'conta inválida no crédito de torneio' using errcode = '22023';
    end if;
    v_ids := v_ids || (v_conta ->> 'player_id')::uuid;
    -- HUMANOS EFETIVOS: quem decide é o banco, com os fatos de TODAS as contas do elenco
    if king_private.conta_efetiva_v1(p_formato, v_conta -> 'mesas') then
      v_efetivos := v_efetivos + 1;
      if (v_conta -> 'abandonou') = 'false'::jsonb then v_ate_o_fim := v_ate_o_fim + 1; end if;
    end if;
  end loop;
  if cardinality(v_ids) <> (select count(distinct x) from unnest(v_ids) as x) then
    raise exception 'conta repetida no crédito de torneio' using errcode = '22023';
  end if;
  -- ordem determinística (como a v2): dois torneios que dividem contas novas não se travam mutuamente
  select array_agg(x order by x) into v_ids from unnest(v_ids) as x;

  -- 3. idempotência: o torneio entra UMA vez; se já entrou, devolve o que foi gravado. Fatos diferentes
  --    dos gravados NUNCA mudam crédito nenhum: só ficam registrados (a auditoria alerta). A impressão é
  --    dos fatos normalizados (contas em ordem; jsonb já ordena as chaves; instante em época, sem fuso).
  select encode(sha256(convert_to(jsonb_build_object(
           'formato', p_formato, 'humanos', p_humanos, 'encerrado', extract(epoch from p_encerrado)::text,
           'contas', jsonb_agg(jsonb_build_object('player_id', lower(c.value ->> 'player_id'),
             'abandonou', c.value -> 'abandonou', 'mesas', c.value -> 'mesas') order by lower(c.value ->> 'player_id'))
         )::text, 'UTF8')), 'hex')
    into v_sha from jsonb_array_elements(p_contas) as c (value);
  insert into king_private.torneios (id, formato, humanos, humanos_efetivos, efetivos_ate_o_fim, fatos_sha256, encerrado_em)
  values (p_torneio, p_formato, p_humanos, v_efetivos, v_ate_o_fim, v_sha, p_encerrado)
  on conflict (id) do nothing;
  if not found then
    update king_private.torneios as t
       set reenvios_divergentes = t.reenvios_divergentes + 1, divergiu_em = now()
     where t.id = p_torneio and t.fatos_sha256 <> v_sha;
    return query select e.player_id, e.xp_delta, false from public.xp_eventos as e
      where e.torneio_id = p_torneio and e.motivo = 'torneio_concluido' order by e.player_id;
    return;
  end if;

  -- 4. progresso das contas — EXATAMENTE como a v2: o dono não lê `players` (só tem REFERENCES); a
  --    conta EXCLUÍDA (lápide em king_private.contas_excluidas) é pulada; a INEXISTENTE reprova a chamada
  --    inteira (23503: erro do servidor, nada é gravado). Depois, trava em ordem fixa.
  foreach v_id in array v_ids loop
    begin
      insert into public.progresso (player_id) values (v_id)
      on conflict (player_id) do nothing;
    exception when foreign_key_violation then
      if not exists (select 1 from king_private.contas_excluidas as x where x.player_id = v_id) then
        raise;
      end if;
    end;
  end loop;
  perform 1 from public.progresso as g where g.player_id = any (v_ids) order by g.player_id for update;

  v_dia := (p_encerrado at time zone 'America/Sao_Paulo')::date;
  for v_conta in select value from jsonb_array_elements(p_contas) loop
    v_id := (v_conta ->> 'player_id')::uuid;
    continue when not exists (select 1 from public.progresso as g where g.player_id = v_id);
    -- anti-farm: torneios JÁ creditados a esta conta no dia, na mesma faixa de EFETIVOS (1 × 2+)
    select count(*) into v_no_dia
      from public.xp_eventos as e
      join king_private.torneios as t on t.id = e.torneio_id
     where e.player_id = v_id and e.motivo = 'torneio_concluido' and e.xp_delta > 0 and t.id <> p_torneio
       and (t.encerrado_em at time zone 'America/Sao_Paulo')::date = v_dia
       and (t.humanos_efetivos = 1) = (v_efetivos = 1);
    -- abandono definitivo enquanto disputava = ZERO (só `false` explícito libera)
    v_xp := case when (v_conta -> 'abandonou') = 'false'::jsonb
                 then king_private.xp_do_torneio_v1(p_formato, v_efetivos, v_conta -> 'mesas', v_no_dia)
                 else 0 end;
    v_ultima := (v_conta -> 'mesas') -> (jsonb_array_length(v_conta -> 'mesas') - 1);
    insert into public.xp_eventos (player_id, torneio_id, partida_id, motivo, posicao, xp_delta)
    values (v_id, p_torneio, null, 'torneio_concluido', (v_ultima ->> 'posicao')::smallint, v_xp)
    on conflict (torneio_id, player_id) where motivo = 'torneio_concluido' do nothing;
    if found then
      update public.progresso as g set xp_total = g.xp_total + v_xp, atualizado_em = now() where g.player_id = v_id;
      player_id := v_id; xp_delta := v_xp; novo := true;
      return next;
    end if;
  end loop;
end $$;

-- 5. permissões: o servidor só EXECUTA; ninguém mais
alter function king_private.mesas_coerentes_v1(text, jsonb) owner to king_progress_owner;
alter function king_private.conta_efetiva_v1(text, jsonb) owner to king_progress_owner;
alter function king_private.xp_do_torneio_v1(text, smallint, jsonb, integer) owner to king_progress_owner;
alter function king_private.creditar_torneio_v1(uuid, text, smallint, timestamptz, jsonb) owner to king_progress_owner;
alter table king_private.torneios owner to king_progress_owner;
alter table king_private.politica_xp owner to king_progress_owner;
revoke all on table king_private.torneios, king_private.politica_xp from public, anon, authenticated, service_role, king_server;
revoke all on function king_private.mesas_coerentes_v1(text, jsonb) from public, anon, authenticated, service_role, king_server;
revoke all on function king_private.conta_efetiva_v1(text, jsonb) from public, anon, authenticated, service_role, king_server;
revoke all on function king_private.xp_do_torneio_v1(text, smallint, jsonb, integer) from public, anon, authenticated, service_role, king_server;
revoke all on function king_private.creditar_torneio_v1(uuid, text, smallint, timestamptz, jsonb) from public, anon, authenticated, service_role;
grant execute on function king_private.creditar_torneio_v1(uuid, text, smallint, timestamptz, jsonb) to king_server;


do $conferencias$
begin
  if (select torneio_ativo from king_private.politica_xp where id) then
    raise exception 'xp-torneio: a política nasceu LIGADA — abortado';
  end if;
  if not has_function_privilege('king_server', 'king_private.creditar_torneio_v1(uuid,text,smallint,timestamptz,jsonb)', 'execute') then
    raise exception 'xp-torneio: king_server sem EXECUTE na função de crédito — abortado';
  end if;
  if has_function_privilege('authenticated', 'king_private.creditar_torneio_v1(uuid,text,smallint,timestamptz,jsonb)', 'execute')
     or has_function_privilege('anon', 'king_private.creditar_torneio_v1(uuid,text,smallint,timestamptz,jsonb)', 'execute') then
    raise exception 'xp-torneio: cliente com EXECUTE na função de crédito — abortado';
  end if;
  if has_table_privilege('king_server', 'king_private.torneios', 'select') then
    raise exception 'xp-torneio: king_server lê king_private.torneios — abortado';
  end if;
  if not (select prosecdef from pg_proc where oid = 'king_private.creditar_torneio_v1(uuid,text,smallint,timestamptz,jsonb)'::regprocedure) then
    raise exception 'xp-torneio: a função de crédito não é SECURITY DEFINER — abortado';
  end if;
  raise notice 'xp-torneio: aplicado e conferido (política DESLIGADA)';
end
$conferencias$;

commit;
