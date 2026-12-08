-- ROLLBACK DA REGRA 3 DE XP (20261207120000_xp_regra3.sql) — SEM PERDA DE XP LEGÍTIMO.
--
-- Colar inteiro no SQL Editor e rodar UMA vez, só com autorização. É uma transação: ou tudo, ou nada.
-- ANTES: o servidor volta a rodar SEM `KING_XP_REGRA=3` (ou a versão anterior). O que ainda estiver no outbox
-- v3 do servidor fica pendente (o banco responde 42883 e nada é perdido nem creditado por outra regra).
--
--   • NENHUM lançamento da regra 3 no ledger → volta ao esquema EXATO de antes: a porta, a composição, o
--     registro dos lançamentos, a coluna e os CHECKs saem; os CHECKs antigos voltam com os mesmos limites
--     (com ou sem a migration de torneio); `partida_id` volta a NOT NULL onde era; a sequência volta a contar
--     só 'partida_concluida'. Partidas registradas pela regra 3 sem lançamento (só contas excluídas) ficam
--     em `king_private.partidas` (versao_regra = 3), inofensivas.
--   • HÁ lançamentos da regra 3 → NADA é apagado. O XP já ganho é legítimo e fica no livro, no saldo e na
--     composição. O servidor PERDE a permissão de chamar creditar_v3: novos créditos v3 ficam impossíveis.
--     (Remover o esquema com créditos exigiria apagar XP de jogadores — decisão do dono, fora daqui.)
--
-- ORDEM com as outras migrations: desfazer ESTA antes de desfazer 20261124120000_xp_torneio (o rollback dela
-- recria os CHECKs sem os motivos da regra 3).

begin;

set local lock_timeout = '5s';

do $rollback$
declare
  v_lancamentos bigint;
  v_com_torneio boolean;
begin
  if to_regprocedure('king_private.creditar_v3(text,text,text,text,timestamptz,timestamptz,smallint,smallint,jsonb)') is null then
    raise notice 'xp-regra3: a migração não está aplicada — nada a fazer';
    return;
  end if;

  -- Em qualquer caso: tira a porta do servidor ANTES de qualquer outra coisa.
  revoke execute on function king_private.creditar_v3(text, text, text, text, timestamptz, timestamptz, smallint, smallint, jsonb)
    from king_server;

  select count(*) into v_lancamentos from public.xp_eventos where motivo in ('partida_v3', 'mesa_torneio_v3');
  if v_lancamentos > 0 then
    raise notice 'xp-regra3: % lançamento(s) da regra 3 preservados; porta do servidor revogada', v_lancamentos;
    return;
  end if;

  v_com_torneio := exists (
    select 1 from pg_catalog.pg_attribute as a
     where a.attrelid = 'public.xp_eventos'::regclass and a.attname = 'torneio_id' and not a.attisdropped);

  drop function king_private.creditar_v3(text, text, text, text, timestamptz, timestamptz, smallint, smallint, jsonb);
  drop table public.xp_composicao_v3;
  drop index public.xp_eventos_v3_uma_vez;
  alter table public.xp_eventos
    drop constraint xp_eventos_origem_v3, drop constraint xp_eventos_motivo, drop constraint xp_eventos_delta;
  if v_com_torneio then
    alter table public.xp_eventos drop constraint xp_eventos_origem;
    alter table public.xp_eventos
      add constraint xp_eventos_motivo check (motivo in ('partida_concluida', 'torneio_concluido')),
      add constraint xp_eventos_origem check (
        (motivo = 'partida_concluida' and partida_id is not null and torneio_id is null) or
        (motivo = 'torneio_concluido' and torneio_id is not null and partida_id is null)),
      add constraint xp_eventos_delta check (
        (motivo = 'partida_concluida' and xp_delta between 0 and 150) or
        (motivo = 'torneio_concluido' and xp_delta between 0 and 500));
  else
    alter table public.xp_eventos
      add constraint xp_eventos_motivo check (motivo in ('partida_concluida')),
      add constraint xp_eventos_delta check (xp_delta between 0 and 150);
    alter table public.xp_eventos alter column partida_id set not null;
  end if;
  alter table public.xp_eventos drop column lancamento_v3;
  drop table king_private.lancamentos_v3;

  -- A sequência volta ao texto de 20261001120000_sequencia.sql.
  execute $sequencia$
create or replace function king_private.sequencia_de(p_player uuid)
returns table (atual integer, recorde integer, ultimo_dia date, partida uuid)
language sql stable
set search_path = ''
as $corpo$
  with qualificadas as (
    select public.dia_de_sao_paulo(q.terminada_em) as dia, e.id, e.partida_id
      from public.xp_eventos as e
      join king_private.partidas as q on q.id = e.partida_id
      cross join king_private.sequencia_inicio as m
     where e.player_id = p_player
       and e.xp_delta > 0
       and e.motivo = 'partida_concluida'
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
$corpo$
$sequencia$;

  raise notice 'xp-regra3: esquema de volta ao anterior (nenhum lançamento da regra 3 existia)';
end
$rollback$;

commit;
