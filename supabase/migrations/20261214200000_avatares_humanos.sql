-- A COLEÇÃO ROYAL DE AVATARES (KING 0.3.0, 14/12/2026) — doze personagens humanos, LIVRES (nível 1).
--
-- ══ O QUE MUDA ══
--
--   Só `king_private.nivel_do_avatar`: os doze ids novos passam a valer nível 1. Os onze bichos continuam
--   EXATAMENTE como em 20261202120000_avatares.sql (mesmos ids, mesmos níveis), e o que não é do catálogo
--   continua nulo.
--
--   rainha, rei, valete, princesa, principe, duquesa, bobo, escudeira, vovo, mestre, conselheira, aprendiz → 1
--
-- ══ POR QUE ══
--
--   O perfil público do ranking (20261207140000_perfil_do_ranking.sql) só aceita em `players.avatar_id` um
--   avatar do catálogo desta função (senão grava NULL), e o ranking (20261207130000_rankings.sql) só mostra o
--   avatar de quem optou por aparecer, filtrado pela mesma função. Sem esta linha, quem escolhesse um
--   personagem para o ranking apareceria com o avatar neutro.
--
-- ══ O QUE NÃO MUDA ══
--
--   • `king_private.avatares_do_jogador` continua devolvendo SÓ os onze bichos, na mesma ordem: o servidor do
--     jogo trata os personagens como livres (não pergunta ao banco por eles), e um servidor ANTIGO que lesse
--     ids novos nesta porta descartaria a resposta inteira — por isso ela fica intocada.
--   • A curva (`public.xp_para_nivel`), `public.nivel_de`, os níveis dos itens, o XP, as contas, os grants.
--   • Nenhum dado é escrito: não há tabela nem coluna nova. `create or replace` mantém dono, ACL e o
--     `search_path` vazio; os revokes abaixo só reafirmam o que já valia.
--
-- ══ ROLLBACK ══
--
--   `supabase/rollback/20261214200000_avatares_humanos_rollback.sql`: devolve o corpo de 20261202120000. Um
--   `players.avatar_id` com personagem que já tenha sido gravado FICA (é escolha da conta); o ranking volta a
--   filtrá-lo para NULL na leitura. Ordem: o servidor pode ir antes ou depois desta migração (não depende dela).

set role king_progress_owner;

create or replace function king_private.nivel_do_avatar(p_avatar text) returns integer
language sql immutable
set search_path = ''
as $$
  select case
    when p_avatar in ('leao', 'coruja', 'panda', 'sapo') then  1
    when p_avatar in ('rainha', 'rei', 'valete', 'princesa', 'principe', 'duquesa',
                      'bobo', 'escudeira', 'vovo', 'mestre', 'conselheira', 'aprendiz') then  1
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

-- ══ GRANTS — reafirmados, contra os privilégios padrão permissivos do Supabase ═══════════════
revoke all on function king_private.nivel_do_avatar(text) from public, anon, authenticated, service_role, king_server;
