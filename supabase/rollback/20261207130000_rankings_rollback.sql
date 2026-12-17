-- ROLLBACK DOS RANKINGS (20261207130000_rankings.sql).
--
-- Remove exatamente o que a migração criou: as duas funções, o índice por data do ledger, a política de
-- leitura do perfil público para o dono e o SELECT nas três colunas de `players`. NÃO toca em
-- `progresso`, `xp_eventos` (linhas), `players` (linhas), no crédito, nos cosméticos nem nos avatares: o
-- XP, o nível e os itens de todo mundo ficam exatamente como estavam. Não há dado a perder: o ranking é
-- só leitura.
--
-- ORDEM AO DESFAZER: primeiro a web volta (sem a função, a tela de ranking mostra "indisponível" e
-- "Meus recordes" continua funcionando), depois este arquivo.

begin;

set role king_progress_owner;

drop function public.ranking_xp(text, integer);
drop function king_private.ranking_xp_em(text, integer, uuid, timestamptz);
drop index public.xp_eventos_por_data;

reset role;

drop policy players_ranking_le_o_perfil_publico on public.players;
revoke select (id, display_name, avatar_id) on table public.players from king_progress_owner;

commit;
