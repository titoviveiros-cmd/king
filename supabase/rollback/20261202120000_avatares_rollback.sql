-- ROLLBACK DOS AVATARES DESBLOQUEÁVEIS (20261202120000_avatares.sql).
--
-- Tira as duas funções. Não há dado a perder: a escolha do avatar mora na sala, não no banco.
-- ORDEM AO DESFAZER: primeiro o servidor do jogo volta (é ele quem chama a porta), depois este arquivo.
-- NÃO toca em `progresso`, `xp_eventos`, `players`, no crédito nem nos cosméticos.

begin;

set role king_progress_owner;
drop function king_private.avatares_do_jogador(uuid);
drop function king_private.nivel_do_avatar(text);
reset role;

commit;
