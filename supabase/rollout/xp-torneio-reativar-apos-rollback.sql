-- XP DE TORNEIO — REABRIR A PORTA DO SERVIDOR DEPOIS DE UM ROLLBACK **COM CRÉDITOS**. Só com autorização
-- expressa do dono e com a causa do rollback corrigida.
--
-- O rollback com créditos preserva o XP, desliga a política e REVOGA o EXECUTE do servidor. Rodar só o
-- xp-torneio-ativar.sql depois dele NÃO basta: todo crédito falharia (42501) e ficaria na fila.
-- Este arquivo devolve a permissão e NÃO liga nada. Depois: auditoria sem alerta, decidir o que fazer com a
-- fila do servidor e, só então, xp-torneio-ativar.sql. (Rollback SEM créditos: usar o xp-torneio-aplicar.sql.)
begin;

do $reabrir$
begin
  if to_regclass('king_private.torneios') is null
     or to_regprocedure('king_private.creditar_torneio_v1(uuid,text,smallint,timestamptz,jsonb)') is null then
    raise exception 'xp-torneio: a migração não está aplicada — usar o xp-torneio-aplicar.sql';
  end if;
  if (select torneio_ativo from king_private.politica_xp where id) is distinct from false then
    raise exception 'xp-torneio: a política precisa estar DESLIGADA para reabrir a porta — abortado';
  end if;
  if exists (select 1 from public.progresso g
      where g.xp_total <> (select coalesce(sum(e.xp_delta), 0) from public.xp_eventos e where e.player_id = g.player_id)) then
    raise exception 'xp-torneio: há saldo diferente do livro — abortado';
  end if;

  grant execute on function king_private.creditar_torneio_v1(uuid, text, smallint, timestamptz, jsonb) to king_server;

  if not has_function_privilege('king_server', 'king_private.creditar_torneio_v1(uuid,text,smallint,timestamptz,jsonb)', 'execute')
     or has_function_privilege('authenticated', 'king_private.creditar_torneio_v1(uuid,text,smallint,timestamptz,jsonb)', 'execute')
     or has_function_privilege('anon', 'king_private.creditar_torneio_v1(uuid,text,smallint,timestamptz,jsonb)', 'execute') then
    raise exception 'xp-torneio: permissões inesperadas depois do GRANT — abortado';
  end if;
  raise notice 'xp-torneio: porta do servidor reaberta (política segue DESLIGADA)';
end
$reabrir$;

commit;
