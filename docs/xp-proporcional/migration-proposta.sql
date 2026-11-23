-- PROPOSTA — NÃO APLICAR. XP do torneio online (política por modalidade).
--
-- Fora de supabase/migrations DE PROPÓSITO: nenhum `db push` a leva. Não foi executada em banco algum
-- (não há Postgres no ambiente local nem na CI). Os números repetem POLITICA_PROVISORIA de
-- apps/server/src/progresso/politicaDeXp.ts — o teste politicaDeXp.migration.test.ts confere a
-- igualdade textual. Antes de virar migration: valores aprovados pelo dono, revisão, teste num
-- Postgres descartável e autorização expressa para produção.
--
-- DESENHO (o mesmo da v2):
--   • o servidor manda FATOS (posição por mesa, participação, captura, pódio); o banco calcula o XP;
--   • `king_server` ganha EXECUTE em UMA função nova e nada mais;
--   • idempotente por (torneio, conta): retry/reconexão/restart devolvem o que já foi gravado;
--   • DUAS chaves para ligar: a variável do servidor e `king_private.politica_xp.torneio_ativo`
--     (padrão FALSE). Com o padrão, a função recusa e nada é creditado — exatamente como hoje.

begin;

create table king_private.politica_xp (
  id             boolean primary key default true check (id),
  torneio_ativo  boolean not null default false,
  atualizado_em  timestamptz not null default now()
);
insert into king_private.politica_xp (id) values (true);

create table king_private.torneios (
  id           uuid primary key,
  formato      text not null check (formato in ('mini16', 'copa32')),
  humanos      smallint not null check (humanos in (1, 2)),   -- 3+ humanos: sem categoria aprovada
  encerrado_em timestamptz not null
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

-- O XP de um torneio para uma conta — o MESMO cálculo de xpDoTorneio() (TS). Inteiros, divisão truncada.
-- XP = base da modalidade × fator da colocação final / 100; ÷4 acima do limite diário; teto 500.
-- p_mesas: [{ "fase": 0.., "posicao": 1..4, "participou": bool }, ...] em ordem de fase.
create function king_private.xp_do_torneio_v1(
  p_formato text, p_humanos smallint, p_mesas jsonb, p_torneios_no_dia integer
) returns integer
language plpgsql immutable
set search_path = ''
as $$
declare
  v_base     integer := case
                          when p_formato = 'copa32' and p_humanos = 2 then 320
                          when p_formato = 'mini16' and p_humanos = 2 then 280
                          when p_formato = 'copa32' and p_humanos = 1 then 250
                          when p_formato = 'mini16' and p_humanos = 1 then 220
                        end;
  v_fases    integer := case p_formato when 'copa32' then 4 else 3 end;
  v_total    integer := jsonb_array_length(p_mesas);
  v_jogadas  integer;
  v_ultima   jsonb;
  v_restam   integer;
  v_fator    integer;
  v_xp       integer;
  v_limite   integer := case when p_humanos = 1 then 2 else 3 end;
begin
  if v_base is null or v_total = 0 then return 0; end if;
  v_ultima := p_mesas -> (v_total - 1);
  -- participação elegível: a última mesa jogada de verdade e ao menos metade das mesas
  select count(*) into v_jogadas from jsonb_array_elements(p_mesas) as e (value) where (e.value ->> 'participou')::boolean;
  if not (v_ultima ->> 'participou')::boolean or v_jogadas * 2 < v_total then return 0; end if;
  v_restam := v_fases - 1 - (v_ultima ->> 'fase')::integer;
  v_fator := case
               when v_restam = 0 then case (v_ultima ->> 'posicao')::smallint when 1 then 150 when 2 then 130 when 3 then 115 else 100 end
               when v_restam = 1 then 80
               when v_restam = 2 and v_fases = 4 then 65
               else 50
             end;
  v_xp := (v_base * v_fator) / 100;
  if p_torneios_no_dia >= v_limite then v_xp := v_xp / 4; end if;
  return least(v_xp, 500);
end $$;

-- creditar_torneio_v1: valida (torneio ENCERRADO pelo servidor, 1–2 humanos, uuids, sem repetição),
-- grava king_private.torneios ON CONFLICT DO NOTHING (idempotência: se já existe, devolve os lançamentos
-- já gravados), conta os torneios do dia (Brasília) de cada conta, chama xp_do_torneio_v1 e lança em
-- xp_eventos + progresso com o mesmo padrão de bloqueio da v2 (FOR UPDATE em progresso, contas excluídas).
-- Recusa com erro se king_private.politica_xp.torneio_ativo = false.
-- (Corpo completo a escrever junto com a fiação do servidor, depois da aprovação dos valores.)

commit;
