-- ROLLBACK DO PERFIL PÚBLICO DO RANKING (20261207140000_perfil_do_ranking.sql).
--
-- Tira exatamente o que a migração criou: o gatilho `players_perfil_publico` e a função
-- `king_private.perfil_publico_valido()`. NÃO apaga nem altera linha nenhuma: os nomes e avatares que as contas
-- já escolheram FICAM em `players` (o CHECK original de 1 a 14 caracteres continua valendo, e a leitura do
-- ranking continua mostrando o avatar só se o nível permitir).
--
-- ORDEM AO DESFAZER: primeiro a web volta (sem o formulário "Seu nome no ranking"), depois este arquivo.

begin;

drop trigger players_perfil_publico on public.players;

set role king_progress_owner;
drop function king_private.perfil_publico_valido();
reset role;

commit;
