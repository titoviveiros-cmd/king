-- ROLLBACK DO XP DE TORNEIO (20261124120000_xp_torneio) — SEM PERDA DE XP LEGÍTIMO.
--
-- Colar inteiro no SQL Editor e rodar UMA vez, só com autorização. É uma transação: ou tudo, ou nada.
--
--   • NENHUM crédito de torneio gravado → volta ao esquema EXATO da v2 (tabelas, coluna, índice,
--     constraints e funções do torneio saem; a v2 segue creditando como antes).
--   • HÁ créditos de torneio → NADA é apagado. O XP já ganho é legítimo e fica no livro e no saldo.
--     O que muda: a política é DESLIGADA (torneio_ativo = false) e o servidor PERDE a permissão de
--     chamar creditar_torneio_v1. Novos créditos ficam impossíveis; o histórico, intacto.
--     (Remover o esquema com créditos exigiria apagar XP de jogadores — decisão do dono, fora daqui.)
--
-- Desligar SEM rollback (o normal, reversível): supabase/rollout/xp-torneio-desativar.sql.

begin;

do $rollback$
declare
  v_creditos bigint;
begin
  if to_regclass('king_private.torneios') is null then
    raise notice 'xp-torneio: a migração não está aplicada — nada a fazer';
    return;
  end if;

  select count(*) into v_creditos from public.xp_eventos where motivo = 'torneio_concluido';

  -- Em qualquer caso: desliga e tira a porta do servidor ANTES de qualquer outra coisa.
  update king_private.politica_xp set torneio_ativo = false, atualizado_em = now();
  revoke execute on function king_private.creditar_torneio_v1(uuid, text, smallint, timestamptz, jsonb) from king_server;

  if v_creditos > 0 then
    raise notice 'xp-torneio: % crédito(s) de torneio preservados; política desligada e porta do servidor revogada', v_creditos;
    return;
  end if;

  -- Sem créditos: volta ao esquema da v2.
  drop function king_private.creditar_torneio_v1(uuid, text, smallint, timestamptz, jsonb);
  drop function king_private.xp_do_torneio_v1(text, smallint, jsonb, integer);
  drop function king_private.conta_efetiva_v1(text, jsonb);
  drop function king_private.mesas_coerentes_v1(text, jsonb);
  drop index public.xp_eventos_torneio_uma_vez;
  alter table public.xp_eventos drop constraint xp_eventos_delta, drop constraint xp_eventos_origem, drop constraint xp_eventos_motivo;
  alter table public.xp_eventos add constraint xp_eventos_motivo check (motivo in ('partida_concluida'));
  alter table public.xp_eventos add constraint xp_eventos_delta check (xp_delta between 0 and 150);
  alter table public.xp_eventos drop column torneio_id;
  alter table public.xp_eventos alter column partida_id set not null;
  drop table king_private.torneios;
  drop table king_private.politica_xp;
  raise notice 'xp-torneio: esquema de volta ao da v2 (nenhum crédito de torneio existia)';
end
$rollback$;

commit;
