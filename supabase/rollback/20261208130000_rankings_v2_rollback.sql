-- ROLLBACK DOS RANKINGS v2 (20261208130000_rankings_v2.sql).
--
-- Remove exatamente as sete funções que a migração criou. NÃO toca na v1 (`public.ranking_xp`,
-- `king_private.ranking_xp_em`, índice, política e SELECT em `players`), em `progresso`, `xp_eventos`,
-- `xp_composicao_v3`, perfis, crédito, cosméticos nem avatares: XP, nível e itens ficam exatamente como estavam.
-- Não há dado a perder: a v2 é só leitura.
--
-- ORDEM AO DESFAZER: primeiro a web volta (sem a v2, a tela lê a v1 e mostra "—" na evolução; a recompensa não
-- mostra a linha do ranking), depois este arquivo.

begin;

set role king_progress_owner;

drop function public.evolucao_do_lancamento(bigint);
drop function public.ranking_xp_v2(text, integer);
drop function king_private.evolucao_do_lancamento_em(uuid, bigint);
drop function king_private.ranking_xp_v2_em(text, integer, uuid, timestamptz);
drop function king_private.recordes_xp_em(uuid, timestamptz, timestamptz);
drop function king_private.posicao_no_corte(boolean, timestamptz, timestamptz, uuid, bigint, boolean);
drop function king_private.janela_do_ranking(text, timestamptz);

reset role;

commit;
