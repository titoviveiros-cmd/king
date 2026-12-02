-- OS AVATARES DESBLOQUEÁVEIS (decisão do dono, 01/12/2026) — 11 avatares, catálogo fechado.
--
-- ══ A TABELA ══
--
--   livres   → 'leao', 'coruja', 'panda', 'sapo'                     (nível 1: de todo mundo)
--   nível  3 → 'raposa'          Raposa             (250 XP)
--   nível  6 → 'macaco'          Macaco             (1.000 XP)
--   nível  9 → 'tucano'          Tucano             (2.200 XP)
--   nível 12 → 'unicornio'       Unicórnio          (3.850 XP)
--   nível 20 → 'leao-imperial'   Leão Imperial      (10.450 XP)  épico
--   nível 23 → 'fenix'           Fênix Dourada      (13.750 XP)  lendário
--   nível 26 → 'dragao'          Dragão Real        (17.500 XP)  supremo
--
-- A CURVA NÃO MUDA (`public.xp_para_nivel`), nem os níveis dos 18 itens de `king_private.nivel_do_item`.
-- Os níveis vêm do XP do BANCO (`public.progresso`), que só o servidor credita: o cliente desenha o
-- cadeado com o mesmo número, mas quem decide se um avatar pode ser escolhido online é o servidor do jogo,
-- perguntando a esta porta.
--
-- ══ AS PORTAS ══
--
--   `king_private.nivel_do_avatar(avatar)` — o nível de cada avatar; `null` fora do catálogo. Só interna.
--   `king_private.avatares_do_jogador(id)` — os avatares que a conta já liberou, na ordem do catálogo.
--     SECURITY DEFINER, EXECUTE só do `king_server`. Conta sem progresso = os quatro livres.
--
-- Avatar não se EQUIPA: é escolhido a cada entrada, e a escolha mora na sala. Por isso não há coluna nem
-- escrita nova. Nada aqui toca em `progresso`, `xp_eventos`, `players`, no crédito ou nos cosméticos.
--
-- ══ ROLLBACK ══
--
-- `supabase/rollback/20261202120000_avatares_rollback.sql`: tira as duas funções. Ordem: primeiro o
-- servidor volta (sem ele, ninguém chama a porta), depois este arquivo. Nada se perde: não há dado novo.

set role king_progress_owner;

create function king_private.nivel_do_avatar(p_avatar text) returns integer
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

create function king_private.avatares_do_jogador(p_id uuid) returns text[]
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_nivel integer;
begin
  if p_id is null then
    raise exception 'sem jogador' using errcode = '22023';
  end if;
  v_nivel := public.nivel_de(coalesce((select g.xp_total from public.progresso as g where g.player_id = p_id), 0));
  return array(
    select a from unnest(array['leao', 'coruja', 'panda', 'sapo', 'raposa', 'macaco', 'tucano', 'unicornio',
                               'leao-imperial', 'fenix', 'dragao']) with ordinality as x(a, n)
     where v_nivel >= king_private.nivel_do_avatar(a)
     order by n);
end $$;

reset role;

-- ══ GRANTS — explícitos, contra os privilégios padrão permissivos do Supabase ═══════════════
revoke all on function king_private.nivel_do_avatar(text) from public, anon, authenticated, service_role, king_server;
revoke all on function king_private.avatares_do_jogador(uuid) from public, anon, authenticated, service_role;
grant execute on function king_private.avatares_do_jogador(uuid) to king_server;
