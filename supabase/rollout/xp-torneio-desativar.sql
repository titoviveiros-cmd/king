-- XP DE TORNEIO — DESATIVAR (EMERGÊNCIA). Efeito imediato: a próxima chamada de crédito é RECUSADA
-- (55000) e o servidor guarda a pendência no outbox. Nada é apagado; XP já ganho fica. Reversível.
update king_private.politica_xp set torneio_ativo = false, atualizado_em = now() where id returning torneio_ativo, atualizado_em;
