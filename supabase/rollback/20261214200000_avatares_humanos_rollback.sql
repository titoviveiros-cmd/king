-- ROLLBACK DA COLEÇÃO ROYAL DE AVATARES (20261214200000_avatares_humanos.sql).
--
-- Devolve `king_private.nivel_do_avatar` ao corpo de 20261202120000_avatares.sql: os doze personagens voltam a
-- ser "fora do catálogo" (nulo). Não apaga nada: um `players.avatar_id` com personagem que já tenha sido gravado
-- fica, e o ranking volta a filtrá-lo para NULL na leitura. NÃO toca em `progresso`, `xp_eventos`, `players`,
-- no crédito, nos cosméticos nem em `king_private.avatares_do_jogador`.

begin;

set role king_progress_owner;

create or replace function king_private.nivel_do_avatar(p_avatar text) returns integer
language sql immutable
set search_path = ''
as $$
  select case
    when p_avatar in ('leao', 'coruja', 'panda', 'sapo') then  1
    when p_avatar = 'raposa'                             then  3
    when p_avatar = 'macaco'                             then  6
    when p_avatar = 'tucano'                             then  9
    when p_avatar = 'unicornio'                          then 12
    when p_avatar = 'leao-imperial'                      then 20
    when p_avatar = 'fenix'                              then 23
    when p_avatar = 'dragao'                             then 26
  end
$$;

reset role;

revoke all on function king_private.nivel_do_avatar(text) from public, anon, authenticated, service_role, king_server;

commit;
